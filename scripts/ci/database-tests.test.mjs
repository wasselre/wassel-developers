import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { find, notStarted, reason, runAll } from './database-tests.mjs';

describe('which database tests the nightly run takes', () => {
  const names = ['test-b-database.mjs', 'test-a-database.mjs', 'test-c-database.mjs', 'verify-a.mjs', 'b-database.test.mjs'];
  it('takes those no unit test and no workflow names, and only database tests', () => {
    expect(notStarted(names, ["spawnSync(process.execPath, ['scripts/test-b-database.mjs'])", '      - run: node scripts/test-c-database.mjs'])).toEqual(['test-a-database.mjs']);
    expect(notStarted(names, [])).toEqual(['test-a-database.mjs', 'test-b-database.mjs', 'test-c-database.mjs']);
  });
  it('does not take a name in a comment, or inside a longer name, for a start', () => {
    const starters = ['// see scripts/test-a-database.mjs\nrun("x")', '/**\n * like test-b-database.mjs\n */', '      # - run: node scripts/test-c-database.mjs', "run('scripts/latest-a-database.mjs', 'scripts/pre-test-b-database.mjs')"];
    expect(notStarted(names, starters)).toEqual(['test-a-database.mjs', 'test-b-database.mjs', 'test-c-database.mjs']);
  });
  it('finds this repository\'s own: some run elsewhere, the rest here', () => {
    const { all, list } = find(fileURLToPath(new URL('../..', import.meta.url)));
    expect(all.length).toBeGreaterThan(list.length);
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((name) => all.includes(name))).toBe(true);
  });
});

describe('the fixed clock', () => {
  it('moves the test and its database to one moment, and time still runs', () => {
    const script = "import { PGlite } from '@electric-sql/pglite'; const db = new PGlite(); const { rows } = await db.query('select now() as at'); const a = Date.now(); await new Promise((r) => setTimeout(r, 20)); console.log(JSON.stringify([rows[0].at.toISOString().slice(0, 13), new Date().toISOString().slice(0, 13), Date.now() > a, new Date('2020-01-02').getFullYear(), new Date() instanceof Date])); process.exit(0)";
    const run = spawnSync(process.execPath, ['--import', './scripts/ci/fixed-clock.mjs', '--input-type=module', '-e', script], { cwd: fileURLToPath(new URL('../..', import.meta.url)), encoding: 'utf8', timeout: 60_000 });
    expect(JSON.parse(run.stdout)).toEqual(['2026-12-14T07', '2026-12-14T07', true, 2020, true]);
  }, 60_000);
  it('is named in the issue, with what it cannot find', () => {
    const moment = readFileSync(new URL('./fixed-clock.mjs', import.meta.url), 'utf8').match(/MOMENT = '([^']+)'/)[1];
    const at = new Date(moment), part = (options) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', ...options }).format(at);
    const said = `${part({ weekday: 'long' })} ${part({ day: 'numeric', month: 'long', year: 'numeric' })}, ${part({ hour: '2-digit', minute: '2-digit' })} in Riyadh`;
    const next = readFileSync(new URL('../../.github/workflows/database-nightly.yml', import.meta.url), 'utf8').split('\n').find((line) => line.includes('REPORT_NEXT:'));
    expect(next).toContain(`${said}, so a fault that shows only at another hour or date is not found here`);
  });
  it('is loaded for every test of the run', () => {
    expect(readFileSync(new URL('./database-tests.mjs', import.meta.url), 'utf8')).toContain("['--import', './scripts/ci/fixed-clock.mjs', join('scripts', name)]");
  });
});

describe('the run', () => {
  const said = [];
  const go = (list, answers) => { said.length = 0; const ran = []; const result = runAll(list, { run: (name) => { ran.push(name); return answers[name]; }, say: (line) => said.push(line), now: () => 0 }); return { ...result, ran }; };
  it('passes when every test passes', () => {
    const { ok, lines } = go(['a', 'b'], { a: { status: 0, output: '' }, b: { status: 0, output: '' } });
    expect([ok, lines]).toEqual([true, ['All 2 database tests passed.']]);
  });
  it('goes on after a failure, shows its last lines and names every failure at the end', () => {
    const { ok, ran, failed } = go(['a', 'b', 'c'], { a: { status: 1, output: 'FAIL the rule\nexpected 1' }, b: { status: 0, output: 'quiet' }, c: { status: null, output: '' } });
    expect([ok, ran, failed]).toEqual([false, ['a', 'b', 'c'], ['a', 'c']]);
    expect(said).toContain('    FAIL the rule');
    expect(said).not.toContain('    quiet');
    expect(said.slice(-3)).toEqual(['2 of 3 database tests failed:', '- a: FAIL the rule', '- c: stopped: it took too long or was ended']);
  });
  it('puts new failures before the known ones, and counts them', () => {
    const known = { status: 1, output: 'AssertionError: KNOWN FAULT, a' }, fresh = { status: 1, output: 'FAIL b' };
    expect(go(['a'], { a: known }).lines).toEqual(['1 of 1 database tests failed (known, nothing new):', '- a: KNOWN FAULT, a']);
    expect(go(['a', 'b'], { a: known, b: fresh }).lines).toEqual(['2 of 2 database tests failed (1 NEW, 1 known):', '- b: FAIL b', '- a: KNOWN FAULT, a']);
  });
  it('says why in one line: the known fault, else the failed check, else the first error', () => {
    expect(reason("ok a\nAssertionError [ERR_ASSERTION]: KNOWN FAULT, a client of `x`: more\n+ actual")).toBe('KNOWN FAULT, a client of x: more');
    expect(reason('PASS a\nFAIL the rule\nError: late')).toBe('FAIL the rule');
    expect(reason('node:internal\nAssertionError [ERR_ASSERTION]: Expected values to be equal:\n1')).toBe('AssertionError [ERR_ASSERTION]: Expected values to be equal:');
    expect(reason('')).toBe('no reason printed');
    expect(reason(`Error: ${'x'.repeat(900)}`)).toHaveLength(400);
  });
  it('fails when there is nothing to run', () => expect(go([], {}).ok).toBe(false));
});
