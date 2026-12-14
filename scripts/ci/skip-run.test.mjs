import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FULL_EVERY_DAYS, notOnlyDocs, sinceOf, skipRun } from './skip-run.mjs';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const SHA = 'a'.repeat(40);
const BEFORE = 'b'.repeat(40);
const OLD = 'c'.repeat(40);
const DAY = 86_400_000;
const NOW = Date.parse('2026-12-08T21:05:00Z');
const run = (fields) => ({ id: 1, head_sha: SHA, event: 'push', path: '.github/workflows/ci.yml', head_branch: 'check/claude-aaaaaaaaaaaa-abc123', status: 'completed', conclusion: 'success', html_url: 'https://github.example/runs/1', created_at: new Date(NOW - DAY).toISOString(), ...fields });

/** A fake GitHub: `runs[query]` answers the runs list (matched by a part of its query), `jobs[id]` a run's jobs. */
const fakeApi = ({ runs = {}, jobs = {} } = {}) => {
  const asked = [];
  const api = async (path) => {
    asked.push(path);
    const jobsOf = path.match(/^actions\/runs\/(\d+)\/jobs/);
    if (jobsOf) return { jobs: jobs[jobsOf[1]] ?? [] };
    const key = Object.keys(runs).find((part) => path.includes(part));
    return { workflow_runs: key ? runs[key] : [] };
  };
  return { api, asked };
};
/** git diff-tree's raw output for the given changes. */
const raw = (entries) => entries.map(([path, oldMode = '100644', newMode = '100644']) => `:${oldMode} ${newMode} ${'1'.repeat(40)} ${'2'.repeat(40)} M\0${path}\0`).join('');
const fakeGit = (changes) => (...args) => (args[0] === 'diff-tree' ? { ok: true, out: raw(changes) } : { ok: false, out: '' });
const screensJobs = [{ name: 'checks', conclusion: 'skipped' }, { name: 'choose', conclusion: 'success' }, { name: 'screens 1/6', conclusion: 'success' }, { name: 'screens 2/6', conclusion: 'success' }];

describe('skipping work already done (BW-2)', () => {
  it('skips a push to main whose exact commit passed on its check/ branch, and only that', async () => {
    const { api, asked } = fakeApi({ runs: { [`head_sha=${SHA}`]: [run({})] } });
    const result = await skipRun({ event: 'push', ref: 'main', sha: SHA, before: BEFORE, forced: 'false', api, git: fakeGit([['src/a.ts']]) });
    expect(result).toEqual({ skip: true, docs: false, why: "GitHub's checks already passed on exactly aaaaaaaaaaaa, on check/claude-aaaaaaaaaaaa-abc123: https://github.example/runs/1" });
    expect(asked[0]).toBe(`actions/workflows/ci.yml/runs?head_sha=${SHA}&event=push&status=success&per_page=50`);
    // Not another commit, another workflow, a failed or running run, main's own run, or a branch that is not a check/ branch.
    for (const other of [{ head_sha: OLD }, { path: '.github/workflows/other.yml' }, { conclusion: 'failure' }, { status: 'in_progress', conclusion: null }, { head_branch: 'main' }, { head_branch: 'check/feature-x' }, { event: 'pull_request' }]) {
      const { api: answer } = fakeApi({ runs: { [`head_sha=${SHA}`]: [run(other)] } });
      expect((await skipRun({ event: 'push', ref: 'main', sha: SHA, before: BEFORE, forced: 'false', api: answer, git: fakeGit([['src/a.ts']]) })).skip, JSON.stringify(other)).toBe(false);
    }
  });

  it('skips a push to main whose files and parent files are those of a commit that passed on its check/ branch', async () => {
    const TREE = 'd'.repeat(40);
    const PARENT_TREE = 'e'.repeat(40);
    const OTHER_PARENT = 'f'.repeat(40);
    const twin = run({ head_sha: OLD, head_branch: 'check/claude-cccccccccccc-abc123', html_url: 'https://github.example/runs/3', head_commit: { id: OLD, tree_id: TREE } });
    const git = (...args) => {
      if (args[0] !== 'rev-parse') return { ok: false, out: '' };
      if (args.at(-1) === `${SHA}^{tree}`) return { ok: true, out: `${TREE}\n` };
      if (args.at(-1) === `${SHA}^1^{tree}`) return { ok: true, out: `${PARENT_TREE}\n` };
      return { ok: false, out: '' };
    };
    const github = (parentTree, runs = [twin]) => async (path) => {
      if (path === `git/commits/${OLD}`) return { parents: [{ sha: OTHER_PARENT }] };
      if (path === `git/commits/${OTHER_PARENT}`) return { tree: { sha: parentTree } };
      if (path.startsWith('actions/workflows/ci.yml/runs?event=push&status=success&per_page=100')) return { workflow_runs: runs };
      return { workflow_runs: [] };
    };
    expect(await skipRun({ event: 'push', ref: 'main', sha: SHA, before: BEFORE, forced: 'false', api: github(PARENT_TREE), git })).toEqual({
      skip: true, docs: false,
      why: "GitHub's checks already passed on cccccccccccc (check/claude-cccccccccccc-abc123), which has exactly the files of aaaaaaaaaaaa, on a parent with exactly the files of aaaaaaaaaaaa's: https://github.example/runs/3",
    });
    // Other base files (another diff), other files, not a check/ branch, a failed run, or git that cannot say: no skip.
    expect((await skipRun({ event: 'push', ref: 'main', sha: SHA, before: BEFORE, forced: 'false', api: github('9'.repeat(40)), git })).skip).toBe(false);
    for (const other of [{ head_commit: { id: OLD, tree_id: '9'.repeat(40) } }, { head_branch: 'main' }, { conclusion: 'failure' }, { head_commit: undefined }]) {
      expect((await skipRun({ event: 'push', ref: 'main', sha: SHA, before: BEFORE, forced: 'false', api: github(PARENT_TREE, [{ ...twin, ...other }]), git })).skip, JSON.stringify(other)).toBe(false);
    }
    expect((await skipRun({ event: 'push', ref: 'main', sha: SHA, before: BEFORE, forced: 'false', api: github(PARENT_TREE), git: fakeGit([['src/a.ts']]) })).skip).toBe(false);
  });

  it('skips a documentation push to main onto a commit that passed, running the documentation guard (docs=true)', async () => {
    const passedBefore = { [`head_sha=${BEFORE}`]: [run({ head_sha: BEFORE, head_branch: 'main', html_url: 'https://github.example/runs/2' })] };
    let result = await skipRun({ event: 'push', ref: 'main', sha: SHA, before: BEFORE, forced: 'false', api: fakeApi({ runs: passedBefore }).api, git: fakeGit([['docs/a.md'], ['README.md']]) });
    expect(result).toEqual({ skip: true, docs: true, why: 'bbbbbbbbbbbb..aaaaaaaaaaaa changes only documentation no check reads, and bbbbbbbbbbbb passed on GitHub: https://github.example/runs/2' });
    // The commit before has no pass of its own: this run checks.
    result = await skipRun({ event: 'push', ref: 'main', sha: SHA, before: BEFORE, forced: 'false', api: fakeApi().api, git: fakeGit([['docs/a.md']]) });
    expect(result).toMatchObject({ skip: false, why: expect.stringMatching(/has no passed run on GitHub to carry over/) });
    // Documentation a check reads, code, a link, a forced push or no earlier commit: this run checks.
    for (const [changes, forced, before] of [[[['docs/onboarding.md']], 'false', BEFORE], [[['src/a.ts']], 'false', BEFORE], [[['docs/a.md', '120000', '120000']], 'false', BEFORE], [[['docs/a.md']], 'true', BEFORE], [[['docs/a.md']], 'false', '0'.repeat(40)], [[['docs/a.md']], 'false', undefined]]) {
      expect((await skipRun({ event: 'push', ref: 'main', sha: SHA, before, forced, api: fakeApi({ runs: passedBefore }).api, git: fakeGit(changes) })).skip, JSON.stringify(changes)).toBe(false);
    }
  });

  it('skips the nightly run on a main unchanged since the last full nightly pass, at most a week apart', async () => {
    const nightly = (fields) => run({ id: 7, event: 'schedule', head_branch: 'main', html_url: 'https://github.example/runs/7', ...fields });
    const ask = (fields, changes = [], jobs = screensJobs) => skipRun({ event: 'schedule', ref: 'main', sha: SHA, api: fakeApi({ runs: { 'event=schedule': [nightly(fields)] }, jobs: { 7: jobs } }).api, git: fakeGit(changes), now: NOW });
    expect(await ask({})).toEqual({ skip: true, docs: false, why: 'main has not changed since the last full nightly pass on aaaaaaaaaaaa: https://github.example/runs/7' });
    expect(await ask({ head_sha: OLD }, [['docs/a.md']])).toMatchObject({ skip: true, why: expect.stringMatching(/changed only documentation/) });
    expect(await ask({ head_sha: OLD }, [['src/a.ts']])).toMatchObject({ skip: false, why: 'main changed since the last full nightly pass on cccccccccccc (src/a.ts)' });
    expect(await ask({ created_at: new Date(NOW - FULL_EVERY_DAYS * DAY).toISOString() })).toMatchObject({ skip: false, why: expect.stringMatching(/7 days old: every screen runs at least once a week/) });
    // A nightly run that skipped its screens (or failed one) is no full pass: an older full pass decides, or none.
    expect(await ask({}, [], [{ name: 'choose', conclusion: 'success' }, { name: 'screens', conclusion: 'skipped' }])).toMatchObject({ skip: false, why: 'no earlier nightly run passed every screen check' });
    expect(await ask({}, [], [...screensJobs, { name: 'screens 3/6', conclusion: 'failure' }])).toMatchObject({ skip: false });
    const runs = { 'event=schedule': [nightly({ id: 9, head_sha: SHA }), nightly({ id: 7, head_sha: OLD })] };
    const older = await skipRun({ event: 'schedule', ref: 'main', sha: SHA, api: fakeApi({ runs, jobs: { 9: [{ name: 'screens', conclusion: 'skipped' }], 7: screensJobs } }).api, git: fakeGit([['src/b.ts']]), now: NOW });
    expect(older).toMatchObject({ skip: false, why: 'main changed since the last full nightly pass on cccccccccccc (src/b.ts)' });
  });

  it('never skips a check/ branch, a pull request or a run started by hand, and runs everything when GitHub cannot be read', async () => {
    const { api } = fakeApi({ runs: { [`head_sha=${SHA}`]: [run({})] } });
    for (const [event, ref] of [['push', 'check/claude-aaaaaaaaaaaa-abc123'], ['pull_request', '12/merge'], ['workflow_dispatch', 'main']]) {
      expect((await skipRun({ event, ref, sha: SHA, before: BEFORE, api, git: fakeGit([]) })).skip, event).toBe(false);
    }
    const broken = await skipRun({ event: 'push', ref: 'main', sha: SHA, before: BEFORE, forced: 'false', api: async () => { throw new Error('GitHub answered 403 for actions/workflows/ci.yml/runs'); }, git: fakeGit([]) });
    expect(broken).toEqual({ skip: false, docs: false, why: 'could not read earlier runs (GitHub answered 403 for actions/workflows/ci.yml/runs)' });
    expect(notOnlyDocs(() => ({ ok: false, out: '' }), BEFORE, SHA)).toBe('git could not compare bbbbbbbbbbbb with aaaaaaaaaaaa');
  });

  it('compares a check/ branch with the earlier commit its name carries, only when that commit passed on a check/ branch', async () => {
    const ref = `check/claude-aaaaaaaaaaaa-d4e5f6s${BEFORE}`;
    const { api, asked } = fakeApi({ runs: { [`head_sha=${BEFORE}`]: [run({ head_sha: BEFORE, head_branch: 'check/claude-bbbbbbbbbbbb-a1b2c3' })] } });
    const found = await sinceOf({ event: 'push', ref, sha: SHA, api });
    expect(found.since).toBe(BEFORE);
    expect(found.why).toMatch(/^GitHub's checks passed on bbbbbbbbbbbb \(check\/claude-bbbbbbbbbbbb-a1b2c3: https:\/\/github\.example\/runs\/1\)/);
    expect(asked).toEqual([`actions/workflows/ci.yml/runs?head_sha=${BEFORE}&event=push&status=success&per_page=50`]);
    // Not a failed, running or main run of it, another workflow or commit, or a branch name without one.
    for (const other of [{ conclusion: 'failure' }, { status: 'in_progress' }, { head_branch: 'main' }, { path: '.github/workflows/other.yml' }, { head_sha: OLD }]) {
      const { api: answer } = fakeApi({ runs: { [`head_sha=${BEFORE}`]: [run({ head_sha: BEFORE, ...other })] } });
      expect((await sinceOf({ event: 'push', ref, sha: SHA, api: answer })).since, JSON.stringify(other)).toBeNull();
    }
    for (const [event, name] of [['push', 'check/claude-aaaaaaaaaaaa-d4e5f6'], ['push', 'main'], ['pull_request', ref], ['push', `check/claude-aaaaaaaaaaaa-s${SHA}`]]) {
      const { api: none, asked: none2 } = fakeApi({ runs: { [`head_sha=${BEFORE}`]: [run({ head_sha: BEFORE })] } });
      const result = await sinceOf({ event, ref: name, sha: SHA, api: none });
      expect(result.since, name).toBeNull();
      if (!name.includes(`s${SHA}`)) expect(none2).toEqual([]);
    }
    const broken = await sinceOf({ event: 'push', ref, sha: SHA, api: async () => { throw new Error('GitHub answered 502'); } });
    expect(broken).toEqual({ since: null, why: "could not read bbbbbbbbbbbb's runs (GitHub answered 502); comparing with main" });
  });

  it('is wired into job choose with read-only access to earlier runs; checks, preview and screens follow it', () => {
    const ci = readFileSync(join(REPO, '.github/workflows/ci.yml'), 'utf8');
    const job = (name) => { const from = ci.indexOf(`\n  ${name}:\n`); const next = ci.slice(from + 1).search(/\n  [a-z-]+:\n/); return ci.slice(from, next === -1 ? undefined : from + 1 + next); };
    // The workflow's own token reads the repository; only choose reads earlier runs, only nightly-report writes issues.
    const grants = ci.split('\n').filter((line) => /^\s*[a-z-]+: (read|write|none)$/.test(line)).map((line) => line.trim());
    expect(grants).toEqual(['contents: read', 'contents: read', 'actions: read', 'contents: read', 'issues: write']);
    expect(ci).toMatch(/\npermissions:\n  contents: read\njobs:|\npermissions:\n  contents: read\n/);
    const chooser = job('choose');
    expect(chooser).toMatch(/permissions:\n\s+contents: read\n\s+actions: read\n/);
    expect(chooser).toContain('skip: ${{ steps.skip.outputs.skip }}');
    const skip = chooser.indexOf('id: skip\n        run: node scripts/ci/skip-run.mjs');
    expect(skip).toBeGreaterThan(-1);
    expect(skip).toBeLessThan(chooser.indexOf('- run: npm ci'));
    expect(chooser).toContain('GH_TOKEN: ${{ github.token }}');
    expect(chooser).toMatch(/- run: npm ci\n\s+if: steps\.skip\.outputs\.skip != 'true' \|\| steps\.skip\.outputs\.docs == 'true'/);
    expect(chooser).toMatch(/if: steps\.skip\.outputs\.docs == 'true'\n\s+run: node scripts\/audit-isolation\.mjs/);
    for (const name of ['static', 'build']) expect(job(name), name).toMatch(/needs: choose\n\s+if: github\.event_name != 'schedule' && needs\.choose\.outputs\.skip != 'true'/);
    // The unit tests still run on main when its check/ branch passed (that branch ran only the ones its diff reaches);
    // only documentation, or the nightly run, skips them.
    expect(job('units')).toMatch(/needs: choose\n\s+if: github\.event_name != 'schedule' && needs\.choose\.outputs\.units != 'none' && \(needs\.choose\.outputs\.skip != 'true' \|\| needs\.choose\.outputs\.docs != 'true'\)/);
    expect(chooser).toMatch(/schedule:\*\) echo 'units=none' ;;\n\s+push:main\|workflow_dispatch:\*\) echo 'units=all'; echo 'parts=\["1\/4","2\/4","3\/4","4\/4"\]' ;;\n\s+\*\) echo 'units=related'; echo 'parts=\["1\/4","2\/4","3\/4","4\/4"\]' ;;/);
    // The earlier passed commit a check/ branch names reaches the screen choice and every part of the unit tests.
    expect(chooser).toContain('since: ${{ steps.skip.outputs.since }}');
    expect(chooser).toMatch(/run: node scripts\/ci\/github-screens\.mjs\n(\s+[A-Za-z_]+:.*\n)*\s+CI_SINCE: \$\{\{ steps\.skip\.outputs\.since \}\}/);
    expect(job('units')).toContain('CI_SINCE: ${{ needs.choose.outputs.since }}');
    // A hung job stops at its own limit, not GitHub's six hours.
    for (const [name, minutes] of [['static', 30], ['build', 30], ['units', 30], ['choose', 15], ['preview', 30], ['screens', 90], ['nightly-report', 5]]) expect(job(name), name).toContain(`timeout-minutes: ${minutes}\n`);
  });
});
