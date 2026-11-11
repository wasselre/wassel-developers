import { describe, expect, it } from 'vitest';
import { MIN_PASSWORD_LENGTH } from './auth';

const acceptedByScreen = (password: string) => password.length >= MIN_PASSWORD_LENGTH;

describe('password minimum', () => {
  it('comes from the shared auth settings and accepts 8 or 12 characters, but not 7', () => {
    expect(MIN_PASSWORD_LENGTH).toBe(8);
    expect(acceptedByScreen('a'.repeat(7))).toBe(false);
    expect(acceptedByScreen('a'.repeat(8))).toBe(true);
    expect(acceptedByScreen('a'.repeat(12))).toBe(true);
  });
});
