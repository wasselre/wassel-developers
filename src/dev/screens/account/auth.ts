/** Synthetic authentication adapter used only by account/vite.config.ts; no network or real identity. */
export * from '../../../lib/auth';
import type { MfaFactor } from '../../../lib/auth';

if (!import.meta.env.DEV) throw new Error('Synthetic authentication is development-only.');
const params = new URLSearchParams(location.search);
const scenario = params.get('scenario') ?? '';
const failure = params.get('fail') ?? '';
export const calls: Array<{ action: string; value?: string }> = [];
let failedOnce = false;
const outcome = async (action: string) => {
  calls.push({ action });
  await new Promise((resolve) => setTimeout(resolve, 150));
  if (failure === action && !failedOnce) { failedOnce = true; return { error: 'Could not complete the request. Try again.' }; }
  return { error: null };
};
export const isAuthAvailable = () => true;
export const signIn = async () => ({ ...await outcome('sign-in'), session: null });
export const sendPasswordResetEmail = async () => outcome('reset-email');
export const updatePassword = async () => outcome('password');
export const getSession = async () => {
  await new Promise((resolve) => setTimeout(resolve, 350));
  return scenario === 'expired' ? null : { user: { id: 'synthetic-account' } };
};
export const onAuthChange = () => () => undefined;
export const getCurrentAal = async () => ({ currentLevel: 'aal1', nextLevel: 'aal2', error: null });
const factor: MfaFactor = { id: 'synthetic-factor', friendly_name: 'TEST authenticator', factor_type: 'totp', status: 'verified' };
let removed = false;
export const listMfaFactors = async () => ({ ...await outcome(removed && failure === 'refresh-factors' ? 'refresh-factors' : 'factors'), factors: scenario === 'challenge' || params.get('view') === 'profile' ? (removed ? [] : [factor]) : [] });
export const enrollTotpFactor = async () => {
  const result = await outcome('enroll');
  return { ...result, factorId: result.error ? null : 'synthetic-factor', secret: result.error ? null : 'SYNTHETIC-NOT-A-SECRET',
    qrCode: result.error ? null : 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="192" height="192"%3E%3Crect width="192" height="192" fill="white"/%3E%3Ctext x="16" y="96"%3ESYNTHETIC QR%3C/text%3E%3C/svg%3E' };
};
export const verifyMfaEnrollment = async () => outcome('verify');
export const challengeAndVerifyMfa = async () => outcome('verify');
export const unenrollMfaFactor = async () => { const result = await outcome('unenroll'); if (!result.error) removed = true; return result; };
