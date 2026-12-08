import { describe, expect, it } from 'vitest';
import { startingRent } from './startingRent';

describe('startingRent', () => {
  it('takes the asking rent before the last lease rent', () => {
    expect(startingRent({ asking_rent: 130000, last_rent: 120000 })).toBe('130000');
  });
  it('falls back to the last lease rent', () => {
    expect(startingRent({ asking_rent: null, last_rent: 120000 })).toBe('120000');
  });
  it('is null when neither is known', () => {
    expect(startingRent({ asking_rent: null, last_rent: null })).toBeNull();
    expect(startingRent(null)).toBeNull();
  });
});
