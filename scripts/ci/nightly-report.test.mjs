import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { notPassed, report, TITLE } from './nightly-report.mjs';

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
  });
});
