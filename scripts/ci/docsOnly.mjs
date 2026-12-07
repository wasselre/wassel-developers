/**
 * Reusing a passing cloud result when main gained only documentation (coordinator, 7 Dec 2026).
 *
 * scripts/ship.mjs --cloud and scripts/fleet/release-test.mjs --cloud check one exact commit in Google Cloud (about 25
 * minutes). When main moves meanwhile, the commit is rebased, and the rebased commit used to be checked from the start
 * even when all main gained was a change to a document. Now its result is reused when both hold:
 *   1. every commit main gained since the checked commit's base changes only documentation (below), and none is a
 *      merge commit;
 *   2. the rebased commit's tree differs from the checked commit's tree only in such documentation.
 * The cloud checks read none of those files, so their result is the same for both commits. The light local checks still
 * run on the rebased commit before it is pushed, as on every commit, and they include the two guards that do read
 * documentation (below). Anything else (another path, a merge commit, a rename to or from another path, a link, a
 * submodule) runs the rebased commit's checks in Google Cloud again, as before.
 *
 * Documentation (docsOnlyPath): docs/**\/*.md and the top-level *.md files (README.md, AGENTS.md, CLAUDE.md), each a
 * plain file (mode 100644 or 100755) or deleted, except the files a check reads (READ_BY_CHECKS). Two guards read
 * documentation; the light local checks run both on the rebased commit (verify.mjs "guards"):
 *   - scripts/audit-isolation.mjs reads every file in the checkout for the source system's addresses;
 *   - scripts/fleet/lib/controlBinding.mjs (from audit-isolation) reads every line of docs/ while Control is moved.
 * The cloud-only checks (the screen checks, design rendered and, in a full run, every test, the build and the worker's
 * typecheck) read no file this list lets through: a test or check that starts reading one belongs in READ_BY_CHECKS.
 */
import { spawnSync } from 'node:child_process';
import { SCOPES } from './cloudCheck.mjs';
import { githubToken, latestRun, repoSlug } from './github.mjs';

/** Documentation that a test or check reads, so a change to it is checked again like code. */
export const READ_BY_CHECKS = new Map([
  ['docs/cloud-run.md', 'server/vercelParity.test.ts reads it'],
  ['docs/onboarding.md', 'scripts/fleet/onboarding.node-test.mjs reads it'],
]);

const PLAIN = new Set(['100644', '100755', '000000']);
const short = (sha) => String(sha).slice(0, 12);
const lines = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean);

/** Whether a change to `path` (relative to the repository, with /) leaves every cloud check's result as it was. */
export function docsOnlyPath(path) {
  return (/^docs\/(?:[^/]+\/)*[^/]+\.md$/.test(path) || /^[^/]+\.md$/.test(path)) && !READ_BY_CHECKS.has(path);
}

/** The entries of `git diff-tree -r --raw --no-renames -z` output: [{ path, oldMode, newMode }]. */
export function rawEntries(text) {
  const parts = text.split('\0');
  const entries = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    if (!parts[i].startsWith(':')) throw new Error(`Unexpected git diff-tree output: ${JSON.stringify(parts[i].slice(0, 80))}`);
    const [oldMode, newMode] = parts[i].slice(1).split(' ');
    entries.push({ path: parts[i + 1], oldMode, newMode });
  }
  return entries;
}

/** Why an entry is not documentation-only, or null when it is. */
export function notDocs({ path, oldMode, newMode }) {
  if (READ_BY_CHECKS.has(path)) return `${path} (${READ_BY_CHECKS.get(path)})`;
  if (!docsOnlyPath(path)) return path;
  if (!PLAIN.has(oldMode) || !PLAIN.has(newMode)) return `${path} (not a plain file: mode ${oldMode} -> ${newMode})`;
  return null;
}

const runGit = (root) => (...args) => {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 });
  return { ok: result.status === 0, out: result.stdout ?? '', err: String(result.stderr || result.error?.message || '').trim() };
};

/**
 * Whether `head` (on `main`) has the same cloud check results as `checked`, a commit whose checks ran: every commit
 * main gained since `checked`'s base, and the difference between the two trees, change only documentation, and `head`
 * carries as many commits on main as `checked` had. `knownBase`: the main commit `checked` was rebased onto and checked
 * against, when the caller knows it (a commit checked in this run).
 * { ok: true, base, commits, paths } or { ok: false, why }. Never throws: a git failure is { ok: false }.
 */
export function docsOnlySince({ root, checked, head, main, knownBase = null, git = runGit(root) }) {
  try {
    if (checked === head) return { ok: false, why: 'it is the same commit' };
    if (!git('merge-base', '--is-ancestor', main, head).ok) return { ok: false, why: `${short(head)} is not on main ${short(main)}` };
    if (git('merge-base', '--is-ancestor', checked, main).ok) return { ok: false, why: `main already contains ${short(checked)}` };
    const merged = git('merge-base', checked, main);
    if (!merged.ok) return { ok: false, why: `${short(checked)} and main have no common commit` };
    const base = merged.out.trim();
    // The commit the checked one was rebased onto, when this run knows it: main must still contain it and it must be
    // where the two meet, or main was rewritten and its diff is not the one that was checked.
    if (knownBase && (!git('merge-base', '--is-ancestor', knownBase, main).ok || base !== knownBase)) {
      return { ok: false, why: `main no longer builds on ${short(knownBase)}, which ${short(checked)} was checked against` };
    }
    const merges = git('rev-list', '--merges', `${base}..${main}`);
    if (!merges.ok) return { ok: false, why: merges.err || 'git rev-list failed' };
    if (lines(merges.out).length) return { ok: false, why: `main gained a merge commit (${short(lines(merges.out)[0])})` };
    const listed = git('rev-list', '--reverse', `${base}..${main}`);
    if (!listed.ok) return { ok: false, why: listed.err || 'git rev-list failed' };
    const commits = lines(listed.out);
    if (!commits.length) return { ok: false, why: `main gained nothing since ${short(base)}` };
    for (const sha of commits) {
      const changed = git('diff-tree', '-r', '--raw', '--no-renames', '--no-commit-id', '-z', sha);
      if (!changed.ok) return { ok: false, why: changed.err || 'git diff-tree failed' };
      const refused = rawEntries(changed.out).map(notDocs).filter(Boolean);
      if (refused.length) return { ok: false, why: `main's ${short(sha)} changes ${refused[0]}` };
    }
    // The rebased commit carries as many commits on main as the checked one had on its base: none dropped or added.
    const own = git('rev-list', '--count', `${base}..${checked}`);
    const carried = git('rev-list', '--count', `${main}..${head}`);
    if (!own.ok || !carried.ok || own.out.trim() !== carried.out.trim()) {
      return { ok: false, why: `${short(head)} carries ${carried.out.trim() || '?'} commit(s) on main where ${short(checked)} had ${own.out.trim() || '?'}` };
    }
    const tree = git('diff-tree', '-r', '--raw', '--no-renames', '-z', checked, head);
    if (!tree.ok) return { ok: false, why: tree.err || 'git diff-tree failed' };
    const entries = rawEntries(tree.out);
    const refused = entries.map(notDocs).filter(Boolean);
    if (refused.length) return { ok: false, why: `${short(head)} differs from ${short(checked)} in ${refused[0]}` };
    return { ok: true, base, commits, paths: entries.map((entry) => entry.path) };
  } catch (error) {
    return { ok: false, why: String(error.message).split('\n')[0] };
  }
}

/**
 * The passing cloud result of `head` for `scope` ({ head, url }), when every check of that scope ended "success" on
 * exactly that commit; null otherwise, and when GitHub cannot be asked.
 */
export async function cloudPassOf({ root, head, scope, deps = {} }) {
  try {
    const { names } = SCOPES[scope];
    const slug = deps.slug ?? repoSlug(root);
    const token = deps.token ?? githubToken(root);
    let last = null;
    for (const name of names) {
      last = await latestRun({ slug, sha: head, name, token, fetchFn: deps.fetchFn ?? fetch });
      if (last?.status !== 'completed' || last.conclusion !== 'success') return null;
    }
    return { head, url: last.details_url };
  } catch {
    return null;
  }
}

/** The line ship and release-test print when they reuse a result. */
export function reuseMessage(passed, head, reuse) {
  return `main gained only documentation since ${short(passed.head)} passed in Google Cloud (${reuse.commits.map(short).join(', ')}), `
    + `and ${short(head)} ${reuse.paths.length ? `differs from it only in ${reuse.paths.join(', ')}, which no cloud check reads` : 'has the same files'}: `
    + `reusing that result (${passed.url}). The light local checks run on ${short(head)}.`;
}
