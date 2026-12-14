import { describe, expect, it } from 'vitest';
import { jobGroup, kindOf, percentile, summarize } from './weekly-usage.mjs';

const ci = '.github/workflows/ci.yml';
const at = (minute) => `2026-12-14T06:${String(minute).padStart(2, '0')}:00Z`;

describe('the weekly usage page', () => {
  it('names what each run was for', () => {
    expect(kindOf({ path: ci, event: 'push', head_branch: 'check/claude-abc' })).toBe('branch check');
    expect(kindOf({ path: ci, event: 'push', head_branch: 'main' })).toBe('main');
    expect(kindOf({ path: ci, event: 'schedule' })).toBe('nightly');
    expect(kindOf({ path: ci, event: 'workflow_dispatch' })).toBe('by hand');
    expect(kindOf({ path: '.github/workflows/database-nightly.yml', name: 'Nightly database tests', event: 'schedule' })).toBe('Nightly database tests');
  });

  it('takes the nearest-rank percentile and groups a job\'s parts', () => {
    expect(percentile([5, 1, 3, null], 0.5)).toBe(3);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9)).toBe(9);
    expect(percentile([], 0.5)).toBeNull();
    expect(jobGroup('unit tests 2/4')).toBe('unit tests');
    expect(jobGroup('screens part 3 (computer)')).toBe('screens part 3');
  });

  it('counts runs, times, machine minutes and unreliable checks', () => {
    const runs = [
      { id: 1, path: ci, event: 'push', head_branch: 'check/a', status: 'completed', conclusion: 'success', run_started_at: at(0), updated_at: at(4) },
      { id: 2, path: ci, event: 'push', head_branch: 'check/b', status: 'completed', conclusion: 'failure', run_started_at: at(0), updated_at: at(10) },
      { id: 3, path: ci, event: 'push', head_branch: 'check/c', status: 'completed', conclusion: 'cancelled', run_started_at: at(0), updated_at: at(1) },
      { id: 4, path: ci, event: 'push', head_branch: 'main', status: 'completed', conclusion: 'success', run_started_at: at(0), updated_at: at(3) },
    ];
    const jobs = new Map([
      [1, [{ name: 'unit tests 1/4', started_at: at(0), completed_at: at(3), conclusion: 'success' }, { name: 'screens', started_at: at(0), completed_at: at(0), conclusion: 'skipped' }]],
      [2, [{ name: 'unit tests 1/4', started_at: at(0), completed_at: at(9), conclusion: 'failure' }]],
      [4, [{ name: 'unit tests 2/4', started_at: at(0), completed_at: at(2), conclusion: 'success' }]],
    ]);
    const unreliable = [
      { line: 'screens chats.mjs: failed, then passed on its retry (first run: cut)', url: 'u1' },
      { line: 'screens chats.mjs: failed, then passed on its retry (first run: late)', url: 'u2' },
      { line: 'units src/a.test.ts: failed, then passed on its retry (first run: x)', url: 'u3' },
    ];
    const page = summarize({ runs, jobs, unreliable, days: 7, since: '2026-12-07T06:00:00Z' });
    expect(page).toContain('4 runs, 14 machine minutes.');
    expect(page).toContain('| branch check | 3 | 1 | 1 | 1 | 4.0 min | 10.0 min | 12 |');
    expect(page).toContain('| main | 1 | 1 | 0 | 0 | 3.0 min | 3.0 min | 2 |');
    expect(page).toContain('- branch check: unit tests: 3.0 min (2 runs)');
    expect(page).toContain('- screens chats.mjs: 2 times');
    expect(page).toContain('- units src/a.test.ts: 1 time');
  });
});
