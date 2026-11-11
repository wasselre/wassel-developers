import { describe, expect, it } from 'vitest';
import { recentChoices } from './choices';

describe('recentChoices', () => {
  it('puts recent choices first and otherwise keeps registry order', () => {
    const choices = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(recentChoices(choices, ['c', 'a']).map((choice) => choice.id)).toEqual(['c', 'a', 'b']);
    expect(recentChoices(choices, []).map((choice) => choice.id)).toEqual(['a', 'b', 'c']);
  });
});
