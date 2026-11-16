import { describe, expect, it } from 'vitest';
import { currentStep, failureText, hasExpired, numberText, stepStates, supportReference, type OnboardingView } from './onboarding';

const base = { step: 'details', mobile_verified: false, email_verified: false, key_saved: false, needs_help: false, last_error: null } as unknown as OnboardingView;
const view = (patch: Partial<OnboardingView>) => ({ ...base, ...patch }) as OnboardingView;

describe('Hatif onboarding steps', () => {
  it('starts at the company details with nothing done', () => {
    expect(stepStates(null).map(s => s.state)).toEqual(['current', 'later', 'later', 'later', 'later', 'later', 'later', 'later', 'later']);
  });

  it('marks earlier steps done and shows "waiting for Hatif" or "needs help" on the current one', () => {
    expect(currentStep(view({ step: 'email_code', email_verified: true }))).toBe('key');
    const waiting = stepStates(view({ step: 'email_code', email_verified: true, last_error: 'no_agreement' }));
    expect(waiting.slice(0, 4).map(s => s.state)).toEqual(['done', 'done', 'done', 'waiting_hatif']);
    const help = stepStates(view({ step: 'payment', needs_help: true, last_error: 'unavailable' }));
    expect(help.find(s => s.key === 'payment')!.state).toBe('needs_help');
    expect(help.find(s => s.key === 'plan')!.state).toBe('done');
  });

  it('says every adapter failure in plain words in both languages, without codes', () => {
    const codes = ['not_configured', 'wrong_code', 'too_many_codes', 'mobile_elsewhere', 'detail_refused', 'not_verified', 'no_agreement', 'not_found',
      'plan_not_eligible', 'number_unavailable', 'access_not_granted', 'trial_no_contract', 'link_revoked', 'wrong_credentials', 'unavailable', 'invalid_response', 'request_failed'];
    for (const code of codes) {
      for (const isAr of [true, false]) {
        const text = failureText(code, isAr);
        expect(text.length).toBeGreaterThan(20);
        expect(text).not.toMatch(/[a-z]+_[a-z]+|Voxa|\d{3}/);
      }
    }
    expect(failureText('something_new', true)).toBe(failureText('request_failed', true));
  });

  it('writes numbers as people read them', () => {
    expect(numberText('+966110000001', v => v)).toBe('011 000 0001');
    expect(numberText('+966500000001', () => '050 000 0001')).toBe('050 000 0001');
    expect(numberText(null, v => v)).toBe('');
  });

  it('works out expiry from Hatif\'s own times and gives support a reference without personal data', () => {
    expect(hasExpired('2000-01-01T00:00:00Z')).toBe(true);
    expect(hasExpired(new Date(Date.now() + 60_000).toISOString())).toBe(false);
    expect(hasExpired(null)).toBe(false);
    expect(supportReference({ id: '1a2b3c4d-0000-4000-8000-000000000000', last_error: 'unavailable' })).toBe('HATIF-1A2B3C4D-UNAVAILABLE');
  });
});
