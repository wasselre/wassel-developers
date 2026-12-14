// The screen checks GitHub's CI chooses (scripts/ci/github-screens.mjs). Everything runs on the computer: a fake git
// and a fake screen map, then a throwaway Git repository for the real diffs. Nothing reaches GitHub.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { changedFiles, chooseForGitHub, describe as say, outputLines, RENDERED_INPUTS } from './github-screens.mjs';
import { githubShards, jobsFor, NIGHTLY_SHARD_SECONDS } from './screens.mjs';
import { frameChecks } from '../product/screen-map.mjs';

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
    // The shell and router outside the layout frame, the access helpers and the package settings: once, on shell.mjs.
    expect(await choose(['src/App.tsx', 'src/lib/access/pages.ts', 'package.json'])).toMatchObject({ screens: 'some', checks: ['shell.mjs'] });
    // How GitHub chooses and runs them is the screen runners' area, the workflow included (m1).
    expect(await choose(['scripts/ci/github-screens.mjs'])).toMatchObject({ screens: 'some', checks: ['standard-controls.mjs'] });
    expect(await choose(['.github/workflows/ci.yml'])).toMatchObject({ screens: 'some', checks: ['standard-controls.mjs'] });
    expect(await choose(['.github/workflows/other.yml'])).toMatchObject({ screens: 'none', built: 0 });
    expect(await choose(['src/pages/New.tsx'])).toMatchObject({ screens: 'some', checks: ['home.mjs'] });
  });

  it('runs every workspace\'s representative, home and shell for the layout frame; buttons once (owner\'s exception, 8 Dec 2026)', async () => {
    const reps = frameChecks();
    const checks = [...new Set([...ALL, ...reps, 'extra.mjs'])].sort();
    const map = { checks, owners: new Map([['src/components/layout/Sidebar.tsx', ['a.mjs']], ['src/components/ui/standard/TaskPage.tsx', ['a.mjs', 'b.mjs']]]) };
    const frame = await choose(['src/components/layout/Sidebar.tsx'], { map, allChecks: () => checks });
    expect(frame).toMatchObject({ screens: 'some', checks: [...new Set(['a.mjs', ...reps])].sort() });
    expect(frame.reason).toMatch(/layout frame changed/);
    expect((await choose(['src/components/ui/standard/TaskPage.tsx'], { map, allChecks: () => checks })).checks).toEqual(expect.arrayContaining(reps));
    expect(await choose(['src/components/ui/standard/Button.tsx'], { map, allChecks: () => checks })).toMatchObject({ screens: 'some', checks: ['standard-controls.mjs'] });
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
    // The design tokens the preview draws with (UI-2).
    for (const file of ['src/index.css', 'tailwind.config.ts', 'postcss.config.js']) expect(await choose([file]), file).toMatchObject({ rendered: true });
    // verify.mjs's own list, so the two never drift apart.
    const verify = readFileSync(join(REPO, 'scripts/verify.mjs'), 'utf8');
    const line = verify.split('\n').find((text) => text.startsWith('if (reachesRendered(') && text.includes('check-design-rendered.mjs'));
    expect([...line.matchAll(/'([^']+)'/g)].map((match) => match[1])).toEqual(RENDERED_INPUTS);
  });
});

describe('what GitHub is given', () => {
  it('writes the choice as step outputs and one readable line', () => {
    const one = [{ name: '1/1', jobs: 'a.mjs|b.mjs' }];
    expect(outputLines({ screens: 'some', checks: ['a.mjs', 'b.mjs'], rendered: false, shards: one })).toEqual(['screens=some', 'checks=a.mjs,b.mjs', 'rendered=false', 'shards=[{"name":"1/1","jobs":"a.mjs|b.mjs"}]']);
    expect(outputLines({ screens: 'all', checks: ALL, rendered: true, shards: one })).toEqual(['screens=all', 'checks=', 'rendered=true', 'shards=[{"name":"1/1","jobs":"a.mjs|b.mjs"}]']);
    expect(outputLines({ screens: 'none', checks: [], rendered: false, shards: one })).toEqual(['screens=none', 'checks=', 'rendered=false', 'shards=[]']);
    expect(say({ screens: 'some', checks: ['a.mjs'], rendered: false, reason: 'the screen map', shards: [{ name: '1/1', jobs: 'a.mjs' }] }))
      .toBe("1 screen check: a.mjs, in 1 part on GitHub's machines (the screen map); design-standard preview check: not reached.");
    expect(say({ screens: 'all', checks: ALL, rendered: true, reason: 'x', shards: [{}, {}] })).toBe("all 6 screen checks, in 2 parts on GitHub's machines (x); design-standard preview check: runs.");
    expect(say({ screens: 'none', checks: [], rendered: false, reason: 'y', shards: [] })).toBe('no screen checks (y); design-standard preview check: not reached.');
  });

  it('runs only the parts of the page groups the map picks (scripts/product/screen-groups.mjs)', async () => {
    const rent = 'src/pages/PropertyManagement/RentPage.tsx';
    const fixture = 'src/dev/screens/property/fixture.ts';
    const map = { checks: [...ALL, 'property.mjs'], owners: new Map([[rent, ['property.mjs']], [fixture, ['property.mjs']]]),
      groups: { 'property.mjs': { variable: 'PROPERTY_GROUPS', names: ['work', 'money', 'leasing'], byFile: new Map([[rent, ['money']]]) } } };
    const jobs = async (files) => (await choose(files, { map })).shards.flatMap((shard) => shard.jobs.split('|')).sort();
    expect(await jobs([rent])).toEqual(jobsFor(['property.mjs']).filter((job) => job.endsWith('_money)')).sort());
    expect(await jobs([rent])).toHaveLength(4);
    expect(await jobs([fixture])).toEqual(jobsFor(['property.mjs']).sort());
    expect(await jobs([rent, fixture])).toHaveLength(12);
  });

  it('gives GitHub parts that are each chosen check once, and none when none is chosen', async () => {
    const some = await choose(['src/pages/A.tsx', 'src/pages/C.tsx']);
    expect(some.shards.flatMap((shard) => shard.jobs.split('|')).sort()).toEqual(['a.mjs', 'c.mjs']);
    const every = await chooseForGitHub({ event: 'schedule', git: fakeGit(), map: async () => MAP, allChecks: () => ['legal.mjs', 'a.mjs'] });
    // A split check is one job per part (scripts/ci/screens.mjs SPLIT).
    expect(every.shards.flatMap((shard) => shard.jobs.split('|')).sort()).toEqual(['a.mjs', 'legal.mjs (computer_ar)', 'legal.mjs (computer_en)', 'legal.mjs (phone_ar)', 'legal.mjs (phone_en)']);
    expect((await choose(['docs/a.md'])).shards).toEqual([]);
    // Every check in the folder: in the long nightly parts at night and by hand, in release-sized ones when the run asks
    // for them (`parts: ship`). Exactly the parts githubShards makes of the real checks with that limit, so a new check
    // changes how many there are, never this test; how many and how long is githubChecks.test.mjs's (BW-2).
    const real = () => readdirSync(join(REPO, 'scripts/product/rendered')).filter((name) => name.endsWith('.mjs')).sort();
    const shards = async (event, extra = {}) => (await chooseForGitHub({ event, git: fakeGit(), map: async () => MAP, allChecks: real, ...extra })).shards;
    const nightly = githubShards(jobsFor(real()), { seconds: NIGHTLY_SHARD_SECONDS });
    const release = githubShards(jobsFor(real()));
    expect(await shards('schedule')).toEqual(nightly);
    expect(await shards('workflow_dispatch')).toEqual(nightly);
    expect(await shards('workflow_dispatch', { parts: 'ship' })).toEqual(release);
    expect(await shards('schedule', { parts: 'ship' })).toEqual(release);
    expect(nightly.length).toBeLessThan(release.length);
  });

  it('wires the workflow to the choice: check branches, nightly and manual runs of all, parts only when something runs', () => {
    const ci = readFileSync(join(REPO, '.github/workflows/ci.yml'), 'utf8');
    const job = (name) => { const from = ci.indexOf(`\n  ${name}:\n`); const next = ci.slice(from + 1).search(/\n  [a-z-]+:\n/); return ci.slice(from, next === -1 ? undefined : from + 1 + next); };
    expect(ci).toMatch(/push:\n\s+branches: \[main, 'check\/\*\*'\]/);
    expect(ci).toMatch(/schedule:\n(\s+#.*\n)*\s+- cron: '17 21 \* \* \*'/);
    expect(ci).toMatch(/\n  workflow_dispatch:/);
    const chooser = job('choose');
    expect(chooser).toMatch(/fetch-depth: 0\n\s+filter: blob:none/);
    expect(chooser).toMatch(/id: choose\n\s+if: steps\.skip\.outputs\.skip != 'true'\n\s+run: node scripts\/ci\/github-screens\.mjs/);
    // The map needs the packages (esbuild); without them every push would run all 62.
    expect(chooser.indexOf('- run: npm ci\n')).toBeGreaterThan(-1);
    expect(chooser.indexOf('- run: npm ci\n')).toBeLessThan(chooser.indexOf('run: node scripts/ci/github-screens.mjs'));
    for (const input of ['CI_EVENT: ${{ github.event_name }}', 'CI_REF: ${{ github.ref_name }}', 'CI_BEFORE: ${{ github.event.before }}', 'CI_AFTER: ${{ github.sha }}', 'CI_FORCED: ${{ github.event.forced }}']) expect(chooser).toContain(input);
    expect(chooser).toContain('CI_PARTS: ${{ github.event.inputs.parts }}');
    // A skipped choice runs no part: the outputs fall back to none.
    expect(chooser).toContain("screens: ${{ steps.choose.outputs.screens || 'none' }}");
    expect(chooser).toContain('checks: ${{ steps.choose.outputs.checks }}');
    expect(chooser).toContain("rendered: ${{ steps.choose.outputs.rendered || 'false' }}");
    expect(chooser).toContain("shards: ${{ steps.choose.outputs.shards || '[]' }}");
    const preview = job('preview');
    expect(preview).toMatch(/needs: choose\n\s+if: needs\.choose\.outputs\.rendered == 'true'/);
    // Both run in the browser image of the repo's own playwright-core, the image the screen checks were made to pass in,
    // with `docker run` after the runner's disk is cleared (a job container starts before any step could clear it).
    const lock = JSON.parse(readFileSync(join(REPO, 'package-lock.json'), 'utf8'));
    expect(ci).toContain(`\n  PLAYWRIGHT_IMAGE: mcr.microsoft.com/playwright:v${lock.packages['node_modules/playwright-core'].version}-noble\n`);
    const inImage = (job, command) => {
      expect(job).not.toMatch(/\n    container:/);
      expect(job).not.toContain('playwright-core install');
      const clear = job.indexOf('run: bash scripts/ci/free-disk.sh');
      const run = job.indexOf('docker run --rm --init -v "$GITHUB_WORKSPACE:/w" -w /w');
      expect(clear).toBeGreaterThan(-1);
      expect(run).toBeGreaterThan(clear);
      expect(job.slice(run)).toContain(`"$PLAYWRIGHT_IMAGE"\n          bash -ceu 'npm ci --no-audit --no-fund && ${command}'`);
      for (const name of ['APP_PROJECT_REF', 'VITE_APP_PROJECT_REF', 'APP_ORIGIN', 'SUPABASE_URL', 'VITE_SUPABASE_URL']) expect(job.slice(run)).toMatch(new RegExp(`-e ${name}\\s`));
    };
    // The clearing removes at least what it removed before (7 Dec), and runs as root only to delete.
    const freeDisk = readFileSync(join(REPO, 'scripts', 'ci', 'free-disk.sh'), 'utf8');
    for (const path of ['/usr/local/lib/android', '/usr/share/dotnet', '/opt/ghc', '/usr/local/.ghcup', '/usr/local/share/boost', '${AGENT_TOOLSDIRECTORY:-/opt/hostedtoolcache}']) expect(freeDisk).toContain(path);
    expect(freeDisk).toMatch(/\nsudo rm -rf "\$\{existing\[@\]\}"\n/);
    inImage(preview, 'node scripts/product/check-design-rendered.mjs');
    const screens = job('screens');
    expect(screens).toMatch(/needs: choose\n\s+if: needs\.choose\.outputs\.screens != 'none'/);
    expect(screens).toMatch(/fail-fast: false\n\s+matrix:\n\s+shard: \$\{\{ fromJSON\(needs\.choose\.outputs\.shards\) \}\}/);
    // Build once: the part builds its checks' pages first; a builder that fails leaves every check to Vite, never stops it.
    inImage(screens, '{ node scripts/ci/preview-builds.mjs --only "$JOBS" --out previews || echo "The pages were not built: every check runs on Vite."; } && node scripts/ci/screens.mjs --jobs 1 --retry ${EVIDENCE:+--evidence "$EVIDENCE"} --only "$JOBS"');
    expect(screens).toContain('-e DESIGN_PREVIEW_BUILDS=/w/previews -e DESIGN_PREVIEW_HEAD=${{ github.sha }}');
    expect(screens).toMatch(/JOBS: \$\{\{ matrix\.shard\.jobs \}\}\n/);
    expect(screens).toMatch(/-e JOBS\s/);
    // Evidence for reviewers on branch and main runs, not on the nightly run.
    expect(screens).toContain("EVIDENCE: ${{ github.event_name != 'schedule' && 'evidence' || '' }}");
    expect(screens).toMatch(/-e EVIDENCE\s/);
    expect(screens).toContain('name: evidence-${{ strategy.job-index }}');
    // The fake project, for every job (CI is no company).
    expect(ci).toMatch(/\nenv:\n  APP_PROJECT_REF: fakelocalproject0000\n  VITE_APP_PROJECT_REF: fakelocalproject0000\n/);
    // The static job runs on every push and pull request as before (but work already done, scripts/ci/skip-run.mjs), and
    // every guard verify.mjs --full runs.
    const checks = job('static');
    expect(checks).toMatch(/\n  static:\n(\s+#.*\n)*\s+needs: choose\n\s+if: github\.event_name != 'schedule' && needs\.choose\.outputs\.skip != 'true'\n/);
    const verify = readFileSync(join(REPO, 'scripts/verify.mjs'), 'utf8');
    const guards = verify.split('\n').find((line) => line.trim().startsWith("['guards',"));
    for (const script of guards.match(/scripts\/[\w/.-]+\.mjs/g)) expect(checks, script).toContain(script.replace('scripts/check-isolation.mjs', 'check:isolation').replace('scripts/check-service-clients.mjs', 'check:service-clients'));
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

  it('lists what a check branch\'s commit changes since it left main, not what main gained after', () => {
    const { run, commit, git } = repo();
    commit('base.txt', '1', 'base');
    run('checkout', '-q', '-b', 'feature');
    commit('feature.tsx', '1', 'feature');
    const after = commit('feature-2.md', '1', 'feature 2');
    run('checkout', '-q', 'main');
    commit('main-only.tsx', '1', 'main moved on');
    run('update-ref', 'refs/remotes/origin/main', 'main');
    expect(changedFiles({ event: 'push', ref: 'check/claude-0123456789ab-x1', before: '0'.repeat(40), after, forced: 'false', git }).files.sort()).toEqual(['feature-2.md', 'feature.tsx']);
    // A commit with no meeting point with main runs everything.
    run('checkout', '-q', '--orphan', 'alone');
    const lone = commit('alone.tsx', '1', 'alone');
    const none = changedFiles({ event: 'push', ref: 'check/claude-0123456789ab-x2', after: lone, git });
    expect(none.files).toBeNull();
    expect(none.why).toMatch(/no meeting point/);
  });

  it('compares a check branch with the earlier passed commit it names, fetched by its id, else with main', () => {
    const SINCE = 'c'.repeat(40);
    const answers = {
      [`cat-file -e ${SINCE}^{commit}`]: { ok: true, out: '' },
      [`diff --name-only --no-renames ${SINCE} ${AFTER}`]: { ok: true, out: 'src/main-gained.tsx\n' },
      'rev-parse --verify --quiet refs/remotes/origin/main': { ok: true, out: '' },
      [`merge-base refs/remotes/origin/main ${AFTER}`]: { ok: true, out: `${BEFORE}\n` },
      [`diff --name-only --no-renames ${BEFORE} ${AFTER}`]: { ok: true, out: 'src/pages/A.tsx\n' },
    };
    const ref = `check/claude-0123456789ab-x4s${SINCE}`;
    expect(changedFiles({ event: 'push', ref, after: AFTER, since: SINCE, git: fakeGit(answers) }).files).toEqual(['src/main-gained.tsx']);
    // Not in the checkout: fetched by its id first.
    let fetched = false;
    const lazy = fakeGit({ ...answers, [`cat-file -e ${SINCE}^{commit}`]: () => ({ ok: fetched, out: '' }), [`fetch --no-tags --depth=1 --filter=blob:none origin ${SINCE}`]: () => { fetched = true; return { ok: true, out: '' }; } });
    expect(changedFiles({ event: 'push', ref, after: AFTER, since: SINCE, git: lazy }).files).toEqual(['src/main-gained.tsx']);
    // GitHub does not give it, or there is none: compared with main as before.
    const gone = fakeGit({ ...answers, [`cat-file -e ${SINCE}^{commit}`]: { ok: false, out: '' } });
    expect(changedFiles({ event: 'push', ref, after: AFTER, since: SINCE, git: gone }).files).toEqual(['src/pages/A.tsx']);
    expect(changedFiles({ event: 'push', ref, after: AFTER, since: '', git: fakeGit(answers) }).files).toEqual(['src/pages/A.tsx']);
    expect(changedFiles({ event: 'push', ref, after: AFTER, since: AFTER, git: fakeGit(answers) }).files).toEqual(['src/pages/A.tsx']);
  });

  it('fetches main for a check branch when the checkout lacks it', () => {
    const git = fakeGit({
      [`merge-base refs/remotes/origin/main ${AFTER}`]: { ok: true, out: `${BEFORE}\n` },
      [`diff --name-only --no-renames ${BEFORE} ${AFTER}`]: { ok: true, out: 'src/pages/A.tsx\n' },
    });
    expect(changedFiles({ event: 'push', ref: 'check/codex-0123456789ab-x3', after: AFTER, git }).files).toEqual(['src/pages/A.tsx']);
    expect(git.calls[0]).toBe('rev-parse --verify --quiet refs/remotes/origin/main');
    expect(git.calls[1]).toBe('fetch --no-tags --filter=blob:none origin +refs/heads/main:refs/remotes/origin/main');
  });

  it('runs everything for a pull request checkout that is not a merge', () => {
    const { commit, git } = repo();
    commit('base.txt', '1', 'base');
    commit('next.txt', '1', 'next');
    expect(changedFiles({ event: 'pull_request', git }).files).toBeNull();
  });
});
