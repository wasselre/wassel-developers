import { describe, expect, it } from 'vitest';
import { requiresMfaChallenge } from './authAssurance';

describe('optional two-step sign-in', () => {
  it('allows password sign-in when the account has not enrolled', () => {
    expect(requiresMfaChallenge({ currentLevel: 'aal1', nextLevel: 'aal1', error: null })).toBe(false);
  });
  it('requires the second factor after an enrolled account signs in with its password', () => {
    expect(requiresMfaChallenge({ currentLevel: 'aal1', nextLevel: 'aal2', error: null })).toBe(true);
  });
  it('accepts a verified second factor', () => {
    expect(requiresMfaChallenge({ currentLevel: 'aal2', nextLevel: 'aal2', error: null })).toBe(false);
  });
  it('fails closed when the account assurance level cannot be established', () => {
    for (const result of [
      { currentLevel: null, nextLevel: null, error: null },
      { currentLevel: 'aal1', nextLevel: null, error: null },
      { currentLevel: 'aal1', nextLevel: 'aal1', error: 'Lookup failed' },
    ] as const) expect(requiresMfaChallenge(result)).toBe(true);
  });
});
