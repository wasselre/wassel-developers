/** Enrollment is optional; enrolled accounts must still verify their factor. */
export function requiresMfaChallenge(result: {
  currentLevel: 'aal1' | 'aal2' | null;
  nextLevel: 'aal1' | 'aal2' | null;
  error: string | null;
}): boolean {
  return Boolean(result.error) || !result.currentLevel || !result.nextLevel ||
    (result.currentLevel !== 'aal2' && result.nextLevel === 'aal2');
}
