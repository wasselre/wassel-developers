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

  it('is complete when nothing is required', () => {
    expect(setupProgress([])).toEqual({ complete: 0, total: 0, percent: 100, done: true });
  });
});
