// Reusing a passing cloud result when main gained only documentation (scripts/ci/docsOnly.mjs): everything here runs on
// the computer against a throwaway Git repository and fake GitHub answers; nothing reaches GitHub or Google Cloud.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { cloudPassOf, docsOnlyPath, docsOnlySince, rawEntries, READ_BY_CHECKS, reuseMessage } from './docsOnly.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../..');
const dirs = [];
afterEach(() => { while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true }); });

/** A repository with main at B (code, docs and a README); returns helpers that commit on branches. */
function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'docs-only-'));
  dirs.push(dir);
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'test');
  git('config', 'commit.gpgsign', 'false');
  const write = (files) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      if (text === null) git('rm', '-q', path); else { writeFileSync(join(dir, path), text); git('add', path); }
    }
  };
  const commit = (files, message = 'change') => { write(files); git('commit', '-q', '--allow-empty', '-m', message); return git('rev-parse', 'HEAD'); };
  const base = commit({ 'src/app.ts': 'export const a = 1;\n', 'docs/a.md': '# A\n', 'docs/cloud-run.md': '# Cloud Run\n', 'README.md': '# Readme\n', 'AGENTS.md': '# Agents\n' }, 'base');
  return { dir, git, write, commit, base };
}

/** checked = base + a code change on a feature branch; main gains `mainFiles`; head = checked rebased onto main. */
function scenario(mainFiles, { featureFiles = { 'src/app.ts': 'export const a = 2;\n' } } = {}) {
  const r = repo();
  r.git('checkout', '-q', '-b', 'feature');
  const checked = r.commit(featureFiles, 'feature');
  r.git('checkout', '-q', 'main');
  const main = typeof mainFiles === 'function' ? mainFiles(r) : r.commit(mainFiles, 'main moved');
  r.git('checkout', '-q', 'feature');
  r.git('rebase', '-q', 'main');
  return { ...r, checked, main, head: r.git('rev-parse', 'HEAD') };
}

describe('which paths count as documentation', () => {
  it('takes docs/**/*.md and the top-level .md files, except those a check reads', () => {
    for (const path of ['docs/a.md', 'docs/sales/broker-portal.md', 'docs/x/y/z.md', 'README.md', 'AGENTS.md', 'CLAUDE.md', 'docs/design-standard.md', 'docs/deployment.md']) {
      expect(docsOnlyPath(path), path).toBe(true);
    }
    for (const path of ['docs/cloud-run.md', 'docs/onboarding.md', 'src/x.md', 'scripts/README.md', 'control/README.md', 'infra/x/README.md',
      'docs/sales/screenshots/a.png', 'docs/x.mdx', 'docs/developer-handoffs/tiktok/prepare-fixtures.py', 'docs/x.md/y.ts', 'docs', 'docs/', 'package.json', 'README.MD']) {
      expect(docsOnlyPath(path), path).toBe(false);
    }
  });

  it('reads git diff-tree -z output, whatever the file names hold', () => {
    const text = ':100644 100644 aaa bbb M\0docs/a b.md\0:000000 100644 000 ccc A\0docs/:colon.md\0:100644 000000 ddd 000 D\0docs/عربي.md\0';
    expect(rawEntries(text)).toEqual([
      { path: 'docs/a b.md', oldMode: '100644', newMode: '100644' },
      { path: 'docs/:colon.md', oldMode: '000000', newMode: '100644' },
      { path: 'docs/عربي.md', oldMode: '100644', newMode: '000000' },
    ]);
    expect(rawEntries('')).toEqual([]);
    expect(() => rawEntries('docs/a.md\0:100644')).toThrow(/Unexpected/);
  });
});

describe('whether a rebased commit keeps the checked commit\'s cloud result', () => {
  it('reuses it when main gained only documentation and the trees differ only there', () => {
    const s = scenario({ 'docs/a.md': '# A, edited\n', 'README.md': '# Readme, edited\n', 'docs/new/b.md': 'new\n' });
    const result = docsOnlySince({ root: s.dir, checked: s.checked, head: s.head, main: s.main });
    expect(result).toEqual({ ok: true, base: s.base, commits: [s.main], paths: ['README.md', 'docs/a.md', 'docs/new/b.md'] });
  });

  it('follows several documentation commits, a deleted document and an empty commit', () => {
    const s = scenario((r) => { r.commit({ 'AGENTS.md': '# Agents, edited\n' }); r.commit({}, 'empty'); return r.commit({ 'docs/a.md': null }); });
    const result = docsOnlySince({ root: s.dir, checked: s.checked, head: s.head, main: s.main });
    expect(result.ok).toBe(true);
    expect(result.commits).toHaveLength(3);
    expect(result.paths).toEqual(['AGENTS.md', 'docs/a.md']);
  });

  it('reuses it when the feature and main edited the same document', () => {
    const s = scenario({ 'docs/a.md': '# A\n\nmain\n' }, { featureFiles: { 'src/app.ts': 'export const a = 2;\n', 'docs/a.md': 'feature\n# A\n' } });
    const result = docsOnlySince({ root: s.dir, checked: s.checked, head: s.head, main: s.main });
    expect(result).toMatchObject({ ok: true, paths: ['docs/a.md'] });
  });

  it('checks again when main gained code, a document a check reads, or a file outside docs/', () => {
    for (const [files, reason] of [
      [{ 'src/other.ts': 'x\n' }, /main's [0-9a-f]{12} changes src\/other\.ts$/],
      [{ 'docs/a.md': 'edited\n', 'package.json': '{}\n' }, /changes package\.json/],
      [{ 'docs/cloud-run.md': 'edited\n' }, /docs\/cloud-run\.md \(server\/vercelParity\.test\.ts reads it\)/],
      [{ 'scripts/README.md': 'x\n' }, /changes scripts\/README\.md/],
      [{ 'docs/shot.png': 'png\n' }, /changes docs\/shot\.png/],
    ]) {
      const s = scenario(files);
      const result = docsOnlySince({ root: s.dir, checked: s.checked, head: s.head, main: s.main });
      expect(result.ok, JSON.stringify(files)).toBe(false);
      expect(result.why).toMatch(reason);
    }
  });

  it('checks again when a document becomes a link or moves outside docs/', () => {
    const linked = scenario((r) => { symlinkSync('../src/app.ts', join(r.dir, 'docs/link.md')); r.git('add', 'docs/link.md'); r.git('commit', '-q', '-m', 'link'); return r.git('rev-parse', 'HEAD'); });
    expect(docsOnlySince({ root: linked.dir, checked: linked.checked, head: linked.head, main: linked.main }).why).toMatch(/docs\/link\.md \(not a plain file: mode 000000 -> 120000\)/);
    const moved = scenario((r) => { r.git('mv', 'docs/a.md', 'src/a.md'); r.git('commit', '-q', '-m', 'move'); return r.git('rev-parse', 'HEAD'); });
    expect(docsOnlySince({ root: moved.dir, checked: moved.checked, head: moved.head, main: moved.main }).why).toMatch(/changes src\/a\.md/);
  });

  it('checks again when main gained a merge commit, even of documentation', () => {
    const s = scenario((r) => {
      r.git('checkout', '-q', '-b', 'side');
      r.commit({ 'docs/side.md': 'side\n' });
      r.git('checkout', '-q', 'main');
      r.commit({ 'docs/a.md': 'edited\n' });
      r.git('merge', '-q', '--no-ff', '-m', 'merge', 'side');
      return r.git('rev-parse', 'HEAD');
    });
    expect(docsOnlySince({ root: s.dir, checked: s.checked, head: s.head, main: s.main }).why).toMatch(/main gained a merge commit/);
  });

  it('checks again when the rebased commit itself differs in more than documentation', () => {
    const s = scenario({ 'docs/a.md': 'edited\n' });
    s.write({ 'src/app.ts': 'export const a = 3;\n' });
    s.git('commit', '-q', '--amend', '--no-edit');
    const amended = s.git('rev-parse', 'HEAD');
    const result = docsOnlySince({ root: s.dir, checked: s.checked, head: amended, main: s.main });
    expect(result).toEqual({ ok: false, why: `${amended.slice(0, 12)} differs from ${s.checked.slice(0, 12)} in src/app.ts` });
  });

  it('checks again when the rebased commit carries a commit more or less than the checked one', () => {
    const s = scenario({ 'docs/a.md': 'edited\n' });
    const extra = s.commit({ 'docs/b.md': 'mine\n' }, 'one more document');
    expect(docsOnlySince({ root: s.dir, checked: s.checked, head: extra, main: s.main }).why)
      .toBe(`${extra.slice(0, 12)} carries 2 commit(s) on main where ${s.checked.slice(0, 12)} had 1`);
  });

  it('checks again when main was rewritten under the base the commit was checked against', () => {
    // checked sits on C2 (code); main is then rewritten to base + a document, and the rebase replays C2 and the feature.
    const r = repo();
    const c2 = r.commit({ 'src/app.ts': 'export const a = 5;\n' }, 'C2');
    r.git('checkout', '-q', '-b', 'feature');
    const checked = r.commit({ 'src/feature.ts': 'export const f = 1;\n' }, 'feature');
    r.git('checkout', '-q', 'main');
    r.git('reset', '-q', '--hard', r.base);
    const main = r.commit({ 'docs/a.md': 'rewritten\n' }, 'C2 rewritten');
    r.git('checkout', '-q', 'feature');
    r.git('rebase', '-q', 'main');
    const head = r.git('rev-parse', 'HEAD');
    expect(docsOnlySince({ root: r.dir, checked, head, main, knownBase: c2 }).why).toBe(`main no longer builds on ${c2.slice(0, 12)}, which ${checked.slice(0, 12)} was checked against`);
    // The known base of a normal rebase passes.
    const s = scenario({ 'docs/a.md': 'edited\n' });
    expect(docsOnlySince({ root: s.dir, checked: s.checked, head: s.head, main: s.main, knownBase: s.base }).ok).toBe(true);
  });

  it('refuses the cases that are not a rebase onto a moved main, and never throws', () => {
    const s = scenario({ 'docs/a.md': 'edited\n' });
    expect(docsOnlySince({ root: s.dir, checked: s.checked, head: s.checked, main: s.main }).why).toBe('it is the same commit');
    expect(docsOnlySince({ root: s.dir, checked: s.head, head: s.checked, main: s.main }).why).toMatch(/is not on main/);
    expect(docsOnlySince({ root: s.dir, checked: s.base, head: s.head, main: s.main }).why).toMatch(/main already contains/);
    const still = scenario((r) => r.base);
    expect(docsOnlySince({ root: still.dir, checked: still.checked, head: still.commit({ 'docs/a.md': 'mine\n' }), main: still.main }).why).toMatch(/main gained nothing/);
    expect(docsOnlySince({ root: s.dir, checked: 'f'.repeat(40), head: s.head, main: s.main }).ok).toBe(false);
    expect(docsOnlySince({ root: join(s.dir, 'missing'), checked: s.checked, head: s.head, main: s.main }).ok).toBe(false);
  });
});

describe('the passing result of a commit', () => {
  const sha = 'a'.repeat(40);
  const answer = (runs) => async (url) => {
    const name = decodeURIComponent(new URL(url).searchParams.get('check_name'));
    const run = runs[name];
    return { ok: true, status: 200, json: async () => ({ check_runs: run ? [{ id: 1, name, head_sha: sha, app: { slug: 'google-cloud-build' }, started_at: '2026-12-07T00:00:00Z', ...run }] : [] }) };
  };
  const deps = (runs) => ({ slug: 'o/r', token: 't', fetchFn: answer(runs) });
  const done = (conclusion, url = 'https://x/run') => ({ status: 'completed', conclusion, details_url: url });

  it('is found only when every check of the scope ended "success" on that commit', async () => {
    expect(await cloudPassOf({ root: '.', head: sha, scope: 'diff', deps: deps({ 'wassel-developers-ship-checks (wassel-ksa-shared)': done('success'), 'wassel-developers-ship-screens (wassel-ksa-shared)': done('success', 'https://x/screens') }) }))
      .toEqual({ head: sha, url: 'https://x/screens' });
    for (const second of [done('failure'), done('cancelled'), { status: 'in_progress', conclusion: null }, undefined]) {
      expect(await cloudPassOf({ root: '.', head: sha, scope: 'diff', deps: deps({ 'wassel-developers-ship-checks (wassel-ksa-shared)': done('success'), 'wassel-developers-ship-screens (wassel-ksa-shared)': second }) })).toBeNull();
    }
    // A diff result never counts for a locked release's full checks.
    expect(await cloudPassOf({ root: '.', head: sha, scope: 'full', deps: deps({ 'wassel-developers-ship-checks (wassel-ksa-shared)': done('success'), 'wassel-developers-ship-screens (wassel-ksa-shared)': done('success') }) })).toBeNull();
    expect(await cloudPassOf({ root: '.', head: sha, scope: 'diff', deps: { slug: 'o/r', token: 't', fetchFn: async () => { throw new Error('offline'); } } })).toBeNull();
  });

  it('is named in the line ship prints when it reuses it', () => {
    const line = reuseMessage({ head: 'b'.repeat(40), url: 'https://x/run' }, 'c'.repeat(40), { commits: ['d'.repeat(40)], paths: ['docs/a.md'] });
    expect(line).toBe(`main gained only documentation since ${'b'.repeat(12)} passed in Google Cloud (${'d'.repeat(12)}), and ${'c'.repeat(12)} differs from it only in docs/a.md, which no cloud check reads: reusing that result (https://x/run). The light local checks run on ${'c'.repeat(12)}.`);
  });
});

describe('the documents the checks read', () => {
  // A heuristic over the repository's code, YAML and shell files: every line outside a comment that opens, joins,
  // resolves, globs or prints a path and names a document (docs/…, a top-level .md, any .md, or the docs folder) is
  // either a reader in READ_BY_CHECKS, a whole-folder reader inside verify.mjs's guards (which the light local checks
  // run again on the rebased commit), or listed below as not reading a repository document. Anything new fails here, so
  // a test or script that starts reading a document is decided on, not missed.
  const GUARD_READERS = [
    { file: 'scripts/fleet/lib/controlBinding.mjs', text: "filesUnder(join(root, 'docs'))", why: 'the Control deploy-line scan, run by audit-isolation in guards' },
  ];
  const NOT_READS = [
    { file: 'api/_lib/site/owners.ts', text: 'class="docs"', why: 'a CSS class' },
    { file: 'api/_lib/site/sections.ts', text: 'class="docs"', why: 'a CSS class' },
    { file: 'scripts/ai-evals/report.mjs', text: 'owner-report-', why: 'writes a report in its output folder' },
    { file: 'scripts/fleet/geography.mjs', text: 'docs/geography.md', why: 'a message naming the document' },
    { file: 'scripts/fleet/inventory.mjs', text: '<path.md>', why: 'help text' },
    { file: 'scripts/fleet/onboarding.node-test.mjs', text: "'summary.md'", why: 'a file in a temporary folder' },
    { file: 'scripts/marketing/snapchat-test-account.mjs', text: 'snapchat.md', why: 'a message naming the document' },
    { file: 'scripts/session.mjs', text: 'SESSIONS.md', why: 'the session board beside the main checkout' },
  ];
  const NAME = String.raw`[^\s'"\`/\\#)(,;:]+`;
  const ACCESS = /readFileSync|readFile\(|createReadStream|openSync|readdirSync|join\(|resolve\(|new URL\(|glob|\?raw|\bcat\b|\bsed\b|\bgrep\b|\bhead\b|\btail\b|\bcp\b|<\s*\S+\.md/;

  /** [{ path, where, line }]: what each such line names. */
  function namedDocuments() {
    const tracked = execFileSync('git', ['ls-files'], { cwd: REPO, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').filter(Boolean);
    const topLevel = new Set(tracked.filter((file) => /^[^/]+\.md$/.test(file)));
    const files = tracked.filter((file) => /\.(?:[cm]?[jt]sx?|ya?ml|sh)$/.test(file) && !file.startsWith('docs/') && !file.startsWith('scripts/ci/docsOnly'));
    const found = [];
    for (const file of files) {
      readFileSync(join(REPO, file), 'utf8').split('\n').forEach((line, index) => {
        if (/^\s*(?:\/\/|\*|\/\*|#)/.test(line) || !ACCESS.test(line) || !/\.md\b|['"`/]docs\b/.test(line)) return;
        const named = [];
        let rest = line;
        for (const m of line.matchAll(new RegExp(String.raw`docs/((?:${NAME}/)*${NAME}\.md)\b`, 'g'))) { named.push(`docs/${m[1]}`); rest = rest.replace(m[0], ''); }
        for (const m of line.matchAll(/['"`]docs['"`]((?:\s*,\s*['"`][^'"`]+['"`])+)/g)) {
          const path = `docs/${[...m[1].matchAll(/['"`]([^'"`]+)['"`]/g)].map((part) => part[1]).join('/')}`;
          named.push(path.endsWith('.md') ? path : `${path}/ (folder)`);
          rest = rest.replace(m[0], '');
        }
        for (const m of rest.matchAll(new RegExp(String.raw`(?:\.\.?/)*(${NAME}\.md)\b`, 'g'))) named.push(topLevel.has(m[1]) ? m[1] : `? ${m[1]}`);
        if (/['"`](?:\.\.?\/)*docs\/?['"`]/.test(rest) && !named.some((path) => path.endsWith('(folder)'))) named.push('docs/ (folder)');
        for (const path of named) found.push({ path, where: `${file}:${index + 1}`, file, line });
      });
    }
    return found;
  }

  it('lists every document a test or script reads, and every other mention is decided on', () => {
    const found = namedDocuments();
    // The scan finds the readers it knows, so it is not looking at nothing.
    expect(found.find((hit) => hit.path === 'docs/cloud-run.md')?.where).toMatch(/^server\/vercelParity\.test\.ts:/);
    expect(found.find((hit) => hit.path === 'docs/onboarding.md')?.where).toMatch(/^scripts\/fleet\/onboarding\.node-test\.mjs:/);
    const decided = (list, hit) => list.some((entry) => entry.file === hit.file && hit.line.includes(entry.text));
    const open = found.filter((hit) => !READ_BY_CHECKS.has(hit.path) && !decided(GUARD_READERS, hit) && !decided(NOT_READS, hit));
    expect(open.map((hit) => `${hit.path} (${hit.where})`)).toEqual([]);
    // Every entry above still matches a line, so the lists do not outlive the code they describe.
    for (const entry of [...GUARD_READERS, ...NOT_READS]) expect(found.some((hit) => hit.file === entry.file && hit.line.includes(entry.text)), entry.file).toBe(true);
  });
});
