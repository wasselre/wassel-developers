import { describe, expect, it } from 'vitest';
import { setupProgress } from './progress';

describe('setupProgress', () => {
  it('counts done and skipped required items separately, but not optional items', () => {
    expect(setupProgress([
      { required: true, state: 'done' },
      { required: true, state: 'skipped' },
      { required: true, state: 'open' },
      { required: false, state: 'open' },
    ])).toEqual({ complete: 1, skipped: 1, total: 3, percent: 33, done: false });
  });

  it('treats every required item as resolved without inflating the done count', () => {
    expect(setupProgress([{ required: true, state: 'done' }, { required: true, state: 'skipped' }])).toEqual({ complete: 1, skipped: 1, total: 2, percent: 50, done: true });
  });

  it('does not report an empty checklist as complete', () => {
    expect(setupProgress([])).toEqual({ complete: 0, skipped: 0, total: 0, percent: 0, done: false });
    expect(setupProgress([{ required: false, state: 'done' }])).toEqual({ complete: 0, skipped: 0, total: 0, percent: 0, done: false });
  });
});
