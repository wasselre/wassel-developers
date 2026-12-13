import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { notPassed, report, TITLE, WORDS, wordsFrom } from './nightly-report.mjs';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const fakeApi = (issues = []) => {
  const calls = [];
  const api = async (path, { method = 'GET', body } = {}) => {
    calls.push({ path, method, body });
    if (method === 'GET') return issues;
    return {};
  };
  return { api, calls };
};
const passing = { choose: { result: 'success' }, preview: { result: 'success' }, screens: { result: 'success' } };
const failing = { choose: { result: 'success' }, preview: { result: 'skipped' }, screens: { result: 'failure' } };
const ours = { number: 4, title: TITLE, user: { login: 'github-actions[bot]' } };

describe('the nightly run\'s issue (BW-3)', () => {
  it('opens one issue when a job failed or stopped, naming the run and the jobs', async () => {
    expect(notPassed({ ...failing, preview: { result: 'cancelled' } })).toEqual([{ name: 'preview', result: 'cancelled' }, { name: 'screens', result: 'failure' }]);
    const { api, calls } = fakeApi([{ number: 1, title: TITLE, user: { login: 'someone' } }, { number: 2, title: 'Other', user: { login: 'github-actions[bot]' } }]);
    expect(await report({ needs: failing, runUrl: 'https://github.example/runs/9', date: '8 Dec 2026, 00:47 Riyadh', api })).toBe('opened');
    expect(calls[0]).toMatchObject({ path: 'issues?state=open&per_page=100', method: 'GET' });
    expect(calls[1]).toMatchObject({ path: 'issues', method: 'POST', body: { title: 'Nightly screen checks failed' } });
    expect(calls[1].body.body).toContain('did not pass on 8 Dec 2026, 00:47 Riyadh: https://github.example/runs/9');
    expect(calls[1].body.body).toContain('- job `screens`: failure');
    expect(calls[1].body.body).not.toContain('`choose`');
  });

  it('comments on the issue already open instead of opening another, and closes it when a nightly run passes', async () => {
    let { api, calls } = fakeApi([ours]);
    expect(await report({ needs: failing, runUrl: 'https://github.example/runs/10', date: 'd', api })).toBe('commented');
    expect(calls.slice(1)).toEqual([{ path: 'issues/4/comments', method: 'POST', body: { body: expect.stringContaining('https://github.example/runs/10') } }]);
    ({ api, calls } = fakeApi([ours]));
    // A nightly run that skipped its screens (main unchanged) passed too.
    expect(await report({ needs: { ...passing, screens: { result: 'skipped' } }, runUrl: 'https://github.example/runs/11', date: 'd', api })).toBe('closed');
    expect(calls.slice(1)).toEqual([
      { path: 'issues/4/comments', method: 'POST', body: { body: 'The nightly run of d passed: https://github.example/runs/11. Closing.' } },
      { path: 'issues/4', method: 'PATCH', body: { state: 'closed', state_reason: 'completed' } },
    ]);
    ({ api, calls } = fakeApi([]));
    expect(await report({ needs: passing, runUrl: 'u', date: 'd', api })).toBe('nothing');
    expect(calls).toHaveLength(1);
  });

  it('runs after every nightly run, with issues: write on that job only', () => {
    const ci = readFileSync(join(REPO, '.github/workflows/ci.yml'), 'utf8');
    const job = ci.slice(ci.indexOf('\n  nightly-report:\n'));
    expect(job).toMatch(/needs: \[choose, preview, screens\]\n\s+if: always\(\) && github\.event_name == 'schedule'/);
    expect(job).toMatch(/permissions:\n\s+contents: read\n\s+issues: write\n/);
    expect(job).toContain('run: node scripts/ci/nightly-report.mjs');
    expect(job).toContain('NEEDS: ${{ toJSON(needs) }}');
    // The screens keep the words written in the script.
    expect(job).not.toContain('REPORT_');
  });
});

describe('the nightly database tests\' issue', () => {
  const workflow = readFileSync(join(REPO, '.github/workflows/database-nightly.yml'), 'utf8');
  const setting = (name) => workflow.match(new RegExp(`^ +${name}: (.+)$`, 'm'))?.[1];
  const words = wordsFrom({ REPORT_TITLE: setting('REPORT_TITLE'), REPORT_RUN: setting('REPORT_RUN'), REPORT_NEXT: setting('REPORT_NEXT') });
  const failed = { database: { result: 'failure' } }, passed = { database: { result: 'success' } };

  it('has its own title and words; without settings the screens\' words stay', async () => {
    expect(wordsFrom({})).toEqual(WORDS);
    expect(wordsFrom({ REPORT_TITLE: ' ' }).title).toBe(TITLE);
    expect(words.title).toBe('Nightly database tests failed');
    const { api, calls } = fakeApi([ours]);
    expect(await report({ needs: failed, runUrl: 'https://github.example/runs/12', date: 'd', api, words })).toBe('opened');
    expect(calls[1]).toMatchObject({ path: 'issues', method: 'POST', body: { title: words.title } });
    expect(calls[1].body.body).toContain("GitHub's nightly run of the database tests did not pass on d: https://github.example/runs/12");
    expect(calls[1].body.body).toContain('- job `database`: failure');
    expect(calls[1].body.body).not.toMatch(/screen/i);
  });

  it('never touches the screens\' issue, and the screens never touch this one', async () => {
    const database = { ...ours, number: 7, title: words.title };
    let { api, calls } = fakeApi([ours, database]);
    expect(await report({ needs: passed, runUrl: 'u', date: 'd', api, words })).toBe('closed');
    expect(calls.slice(1).map((call) => call.path)).toEqual(['issues/7/comments', 'issues/7']);
    ({ api, calls } = fakeApi([database]));
    expect(await report({ needs: passing, runUrl: 'u', date: 'd', api })).toBe('nothing');
    expect(calls).toHaveLength(1);
  });

  it('runs by the clock or by hand, on one plain machine, with no secret and one right beyond reading', () => {
    const code = workflow.split('\n').filter((line) => !/^\s*#/.test(line)).join('\n');
    expect(code).toMatch(/^on:\n {2}schedule:\n {4}- cron: '41 22 \* \* \*'\n {2}workflow_dispatch:\n/m);
    expect(code).not.toMatch(/push:|pull_request/);
    expect(code).not.toMatch(/secrets\.|vars\./);
    expect(code.match(/runs-on: .+/g)).toEqual(['runs-on: ubuntu-latest', 'runs-on: ubuntu-latest']);
    expect(code).not.toContain('matrix');
    expect(code.match(/: write/g)).toHaveLength(1);
    const [database, reporter] = [code.slice(code.indexOf('\n  database:\n'), code.indexOf('\n  report:\n')), code.slice(code.indexOf('\n  report:\n'))];
    expect(database).toContain('timeout-minutes: 30');
    expect(database).toContain('run: node scripts/ci/database-tests.mjs');
    expect(database).not.toMatch(/permissions|github\.token/);
    expect(reporter).toMatch(/needs: \[database\]\n\s+if: always\(\) && github\.event_name == 'schedule'/);
    expect(reporter).toMatch(/permissions:\n\s+contents: read\n\s+issues: write\n/);
  });
});
