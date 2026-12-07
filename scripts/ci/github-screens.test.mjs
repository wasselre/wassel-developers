// The screen checks GitHub's CI chooses (scripts/ci/github-screens.mjs). Everything runs on the computer: a fake git
// and a fake screen map, then a throwaway Git repository for the real diffs. Nothing reaches GitHub.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { changedFiles, chooseForGitHub, describe as say, outputLines, RENDERED_INPUTS } from './github-screens.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../..');
const BEFORE = 'a'.repeat(40);
const AFTER = 'b'.repeat(40);
// The made-up checks, with the representatives the real rule names (scripts/product/screen-map.mjs AREAS and GENERAL).
const ALL = ['a.mjs', 'b.mjs', 'c.mjs', 'home.mjs', 'shell.mjs', 'standard-controls.mjs'];
const MAP = { checks: ALL, owners: new Map([['src/pages/A.tsx', ['a.mjs']], ['api/x.ts', ['b.mjs']], ['src/pages/B.tsx', ['a.mjs', 'b.mjs']], ['src/pages/C.tsx', ['c.mjs']]]) };

/** A fake git: `answers` maps the joined arguments to { ok, out }; anything else fails. Records every call. */
function fakeGit(answers = {}) {
  const calls = [];
  const git = (...args) => {
    calls.push(args.join(' '));
    const answer = answers[args.join(' ')];
    return typeof answer === 'function' ? answer() : answer ?? { ok: false, out: '', err: 'fatal: not here' };
  };
  return Object.assign(git, { calls });
}
const pushGit = (files) => fakeGit({
  [`cat-file -e ${BEFORE}^{commit}`]: { ok: true, out: '' },
  [`diff --name-only --no-renames ${BEFORE} ${AFTER}`]: { ok: true, out: `${files.join('\n')}\n` },
});
const choose = (files, { map = MAP, ...extra } = {}) => {
  let built = 0;
  const result = chooseForGitHub({
    event: 'push', before: BEFORE, after: AFTER, forced: 'false', git: pushGit(files),
    map: async () => { built += 1; return map; }, allChecks: () => ALL, ...extra,
  });
  return result.then((choice) => ({ ...choice, built }));
};

describe('changedFiles', () => {
  it('reads no diff for the nightly run or a run started by hand: every check runs', () => {
    const git = fakeGit();
    expect(changedFiles({ event: 'schedule', git })).toEqual({ files: null, why: 'the nightly run checks every screen' });
    expect(changedFiles({ event: 'workflow_dispatch', git })).toEqual({ files: null, why: 'a run started by hand checks every screen' });
    expect(git.calls).toEqual([]);
  });

  it('reads a push from its earlier commit to the pushed one', () => {
    expect(changedFiles({ event: 'push', before: BEFORE, after: AFTER, forced: false, git: pushGit(['docs/a.md', 'src/pages/A.tsx']) }))
      .toEqual({ files: ['docs/a.md', 'src/pages/A.tsx'] });
  });

  it('runs everything for a forced push, a push with no earlier commit, or an unknown pushed commit', () => {
    const git = pushGit(['docs/a.md']);
    expect(changedFiles({ event: 'push', before: BEFORE, after: AFTER, forced: true, git }).files).toBeNull();
    expect(changedFiles({ event: 'push', before: BEFORE, after: AFTER, forced: 'true', git }).files).toBeNull();
    expect(changedFiles({ event: 'push', before: '0'.repeat(40), after: AFTER, forced: 'false', git }).files).toBeNull();
    expect(changedFiles({ event: 'push', before: '', after: AFTER, forced: 'false', git }).files).toBeNull();
    expect(changedFiles({ event: 'push', before: undefined, after: AFTER, forced: 'false', git }).files).toBeNull();
    expect(changedFiles({ event: 'push', before: BEFORE, after: 'main', forced: 'false', git }).files).toBeNull();
    expect(git.calls).toEqual([]);
  });

  it('fetches an earlier commit the shallow checkout does not hold, and runs everything when GitHub cannot give it', () => {
    let fetched = false;
    const git = fakeGit({
      [`cat-file -e ${BEFORE}^{commit}`]: () => ({ ok: fetched, out: '' }),
      [`fetch --no-tags --depth=1 origin ${BEFORE}`]: () => { fetched = true; return { ok: true, out: '' }; },
      [`diff --name-only --no-renames ${BEFORE} ${AFTER}`]: { ok: true, out: 'src/pages/A.tsx\n' },
    });
    expect(changedFiles({ event: 'push', before: BEFORE, after: AFTER, forced: 'false', git })).toEqual({ files: ['src/pages/A.tsx'] });
    expect(git.calls).toContain(`fetch --no-tags --depth=1 origin ${BEFORE}`);

    const missing = fakeGit({ [`fetch --no-tags --depth=1 origin ${BEFORE}`]: { ok: false, out: '', err: 'fatal: no such commit' } });
    const gone = changedFiles({ event: 'push', before: BEFORE, after: AFTER, forced: 'false', git: missing });
    expect(gone.files).toBeNull();
    expect(gone.why).toMatch(/did not give the earlier commit aaaaaaaaaaaa/);
  });

  it('runs everything when git cannot compare the two commits', () => {
    const git = fakeGit({ [`cat-file -e ${BEFORE}^{commit}`]: { ok: true, out: '' } });
    const result = changedFiles({ event: 'push', before: BEFORE, after: AFTER, forced: 'false', git });
    expect(result.files).toBeNull();
    expect(result.why).toMatch(/could not compare/);
  });

  it('reads a pull request against the base side of GitHub\'s test merge, and runs everything for any other checkout', () => {
    const merge = 'c'.repeat(40);
    const git = fakeGit({
      'rev-list --parents -n 1 HEAD': { ok: true, out: `${merge} ${BEFORE} ${AFTER}\n` },
      [`diff --name-only --no-renames ${BEFORE} ${merge}`]: { ok: true, out: 'src/pages/A.tsx\n' },
    });
    expect(changedFiles({ event: 'pull_request', git })).toEqual({ files: ['src/pages/A.tsx'] });

    const single = fakeGit({ 'rev-list --parents -n 1 HEAD': { ok: true, out: `${merge} ${BEFORE}\n` } });
    expect(changedFiles({ event: 'pull_request', git: single }).files).toBeNull();
  });

  it('runs everything for any other event', () => {
    expect(changedFiles({ event: 'merge_group', git: fakeGit() }).files).toBeNull();
    expect(changedFiles({ event: undefined, git: fakeGit() }).why).toMatch(/"unknown" event/);
  });
});

describe('chooseForGitHub', () => {
  it('runs no screen check for docs, tests or the build files, without building the screen map', async () => {
    const choice = await choose(['docs/deployment.md', 'README.md', 'src/pages/A.test.tsx', 'cloudbuild/checks.yaml', 'worker/src/x.ts']);
    expect(choice).toMatchObject({ screens: 'none', checks: [], rendered: false, built: 0 });
    expect((await choose([])).reason).toBe('the diff is empty');
  });

  it('runs only the screens the change edits, each changed file once, and says why', async () => {
    const one = await choose(['src/pages/A.tsx', 'docs/a.md']);
    expect(one).toMatchObject({ screens: 'some', checks: ['a.mjs'], rendered: false, built: 1 });
    expect(one.why).toEqual(['a.mjs: src/pages/A.tsx (loaded only here)']);
    expect(await choose(['api/x.ts', 'src/pages/A.tsx'])).toMatchObject({ screens: 'some', checks: ['a.mjs', 'b.mjs'] });
    // A file two checks load runs once, on a check this change already runs when there is one.
    expect(await choose(['src/pages/B.tsx', 'src/pages/A.tsx'])).toMatchObject({ screens: 'some', checks: ['a.mjs'] });
    expect((await choose(['src/pages/B.tsx'])).checks).toHaveLength(1);
  });

  it('runs none for server code no check loads', async () => {
    const none = await choose(['api/unrelated.ts', 'scripts/fleet/x.mjs']);
    expect(none).toMatchObject({ screens: 'none', checks: [], built: 1, reason: 'no screen check loads these files' });
    expect(none.why).toEqual(['no check loads 2 other changed files (api/unrelated.ts, scripts/fleet/x.mjs)']);
  });

  it('runs shared code once, on its representative, and a file outside the map on its workspace\'s check', async () => {
    expect(await choose(['src/components/ui/standard/Button.tsx'])).toMatchObject({ screens: 'some', checks: ['standard-controls.mjs'], rendered: true });
    expect(await choose(['src/components/layout/Sidebar.tsx', 'src/lib/access/pages.ts', 'package.json'])).toMatchObject({ screens: 'some', checks: ['shell.mjs'] });
    // How GitHub chooses is the screen runners' area; the workflow file itself reaches no screen.
    expect(await choose(['scripts/ci/github-screens.mjs'])).toMatchObject({ screens: 'some', checks: ['standard-controls.mjs'] });
    expect(await choose(['.github/workflows/ci.yml'])).toMatchObject({ screens: 'none', built: 0 });
    expect(await choose(['src/pages/New.tsx'])).toMatchObject({ screens: 'some', checks: ['home.mjs'] });
  });

  it('runs all when the map could not be built or the change reaches every check', async () => {
    expect(await choose(['src/pages/A.tsx'], { map: { checks: ALL, error: 'the screen map could not be built: x' } }))
      .toMatchObject({ screens: 'all', checks: ALL, rendered: true, reason: 'the screen map could not be built: x' });
    const small = { checks: ['a.mjs', 'b.mjs'], owners: MAP.owners };
    expect(await choose(['src/pages/A.tsx', 'api/x.ts'], { map: small })).toMatchObject({ screens: 'all', checks: ALL, reason: 'the change reaches every screen check' });
  });

  it('runs all when there is no diff to read', async () => {
    expect(await choose(['docs/a.md'], { event: 'schedule' })).toMatchObject({ screens: 'all', checks: ALL, rendered: true, built: 0 });
    expect(await choose(['docs/a.md'], { forced: 'true' })).toMatchObject({ screens: 'all', reason: 'a forced push has no diff to trust' });
  });

  it('runs the design-standard preview check exactly when verify.mjs would', async () => {
    expect(await choose(['design-standard-preview.html'])).toMatchObject({ rendered: true });
    expect(await choose(['src/dev/designStandardPreview.tsx', 'src/pages/A.tsx'])).toMatchObject({ rendered: true });
    expect(await choose(['src/pages/A.tsx'])).toMatchObject({ rendered: false });
    // verify.mjs's own list, so the two never drift apart.
    const verify = readFileSync(join(REPO, 'scripts/verify.mjs'), 'utf8');
    const line = verify.split('\n').find((text) => text.startsWith('if (touches(') && text.includes('check-design-rendered.mjs'));
    expect([...line.matchAll(/'([^']+)'/g)].map((match) => match[1])).toEqual(RENDERED_INPUTS);
  });
});

describe('what GitHub is given', () => {
  it('writes the choice as step outputs and one readable line', () => {
    expect(outputLines({ screens: 'some', checks: ['a.mjs', 'b.mjs'], rendered: false })).toEqual(['screens=some', 'checks=a.mjs,b.mjs', 'rendered=false']);
    expect(outputLines({ screens: 'all', checks: ALL, rendered: true })).toEqual(['screens=all', 'checks=', 'rendered=true']);
    expect(outputLines({ screens: 'none', checks: [], rendered: false })).toEqual(['screens=none', 'checks=', 'rendered=false']);
    expect(say({ screens: 'some', checks: ['a.mjs'], rendered: false, reason: 'the screen map' }))
      .toBe('1 screen check: a.mjs (the screen map); design-standard preview check: not reached.');
    expect(say({ screens: 'all', checks: ALL, rendered: true, reason: 'x' })).toBe('all 6 screen checks (x); design-standard preview check: runs.');
  });

  it('wires the workflow to the choice: nightly and manual runs of all, the browser only when something runs', () => {
    const ci = readFileSync(join(REPO, '.github/workflows/ci.yml'), 'utf8');
    const rendered = ci.slice(ci.indexOf('\n  rendered:'));
    expect(ci).toMatch(/schedule:\n\s+- cron: '0 21 \* \* \*'/);
    expect(ci).toMatch(/\n  workflow_dispatch:/);
    expect(rendered).toMatch(/fetch-depth: 2/);
    expect(rendered).toMatch(/id: choose\n\s+run: node scripts\/ci\/github-screens\.mjs/);
    expect(rendered).toMatch(/CI_EVENT: \$\{\{ github\.event_name \}\}/);
    expect(rendered).toMatch(/CI_BEFORE: \$\{\{ github\.event\.before \}\}/);
    expect(rendered).toMatch(/CI_FORCED: \$\{\{ github\.event\.forced \}\}/);
    expect(rendered).toMatch(/run: npx playwright-core install chromium/);
    expect(rendered.match(/if: steps\.choose\.outputs\.screens != 'none' \|\| steps\.choose\.outputs\.rendered == 'true'/g)).toHaveLength(2);
    expect(rendered).toMatch(/if: steps\.choose\.outputs\.rendered == 'true'\n\s+run: node scripts\/product\/check-design-rendered\.mjs/);
    expect(rendered).toMatch(/if: steps\.choose\.outputs\.screens == 'all'\n\s+run: node scripts\/product\/check-design-screens\.mjs\n/);
    expect(rendered).toMatch(/if: steps\.choose\.outputs\.screens == 'some'\n\s+env:\n\s+CHECKS: \$\{\{ steps\.choose\.outputs\.checks \}\}\n\s+run: node scripts\/product\/check-design-screens\.mjs --checks "\$CHECKS"/);
    // The checked commit's checks job runs on every push and pull request as before.
    expect(ci.slice(0, ci.indexOf('\n  rendered:'))).toMatch(/\n  checks:\n(\s+#.*\n)*\s+if: github\.event_name != 'schedule'\n/);
  });
});

describe('real diffs', () => {
  const dirs = [];
  afterEach(() => { while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true }); });
  const repo = () => {
    const dir = mkdtempSync(join(tmpdir(), 'github-screens-'));
    dirs.push(dir);
    const run = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    run('init', '-q', '-b', 'main');
    run('config', 'user.email', 'test@example.invalid');
    run('config', 'user.name', 'Test');
    run('config', 'commit.gpgsign', 'false');
    const commit = (file, text, message) => { writeFileSync(join(dir, file), text); run('add', file); run('commit', '-q', '-m', message); return run('rev-parse', 'HEAD'); };
    const git = (...args) => {
      try { return { ok: true, out: run(...args) }; } catch (error) { return { ok: false, out: '', err: String(error.stderr) }; }
    };
    return { dir, run, commit, git };
  };

  it('lists every file of a push of several commits', () => {
    const { commit, git } = repo();
    const before = commit('base.txt', '1', 'base');
    commit('one.md', '1', 'one');
    const after = commit('two.tsx', '1', 'two');
    expect(changedFiles({ event: 'push', before, after, forced: 'false', git }).files.sort()).toEqual(['one.md', 'two.tsx']);
  });

  it('lists only what a pull request changes, not what its base branch gained since', () => {
    const { run, commit, git } = repo();
    commit('base.txt', '1', 'base');
    run('checkout', '-q', '-b', 'feature');
    commit('feature.tsx', '1', 'feature');
    run('checkout', '-q', 'main');
    commit('main-only.tsx', '1', 'main moved on');
    run('merge', '-q', '--no-ff', '--no-edit', 'feature'); // what GitHub checks out: refs/pull/N/merge, base first
    expect(changedFiles({ event: 'pull_request', git }).files).toEqual(['feature.tsx']);
  });

  it('runs everything for a pull request checkout that is not a merge', () => {
    const { commit, git } = repo();
    commit('base.txt', '1', 'base');
    commit('next.txt', '1', 'next');
    expect(changedFiles({ event: 'pull_request', git }).files).toBeNull();
  });
});
