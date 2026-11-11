import { describe, expect, it } from 'vitest';
import { setupProgress } from './progress';

describe('setupProgress', () => {
  it('counts done and skipped required items, but not optional items', () => {
    expect(setupProgress([
      { required: true, state: 'done' },
      { required: true, state: 'skipped' },
      { required: true, state: 'open' },
      { required: false, state: 'open' },
    ])).toEqual({ complete: 2, total: 3, percent: 67, done: false });
  });

  it('does not report an empty checklist as complete', () => {
    expect(setupProgress([])).toEqual({ complete: 0, total: 0, percent: 0, done: false });
    expect(setupProgress([{ required: false, state: 'done' }])).toEqual({ complete: 0, total: 0, percent: 0, done: false });
  });
});
