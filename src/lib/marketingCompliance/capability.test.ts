import { describe, expect, it } from 'vitest';
import { marketingLandingCheckEnabled, permitsMarketingLandingPage } from './capability';

const url = (value: string) => new URL(value);

describe('marketing landing-check capability', () => {
  it('requires both config and environment switches', () => {
    expect(marketingLandingCheckEnabled(true, { aiPolicyReadingEnabled: false, landingPageChecksEnabled: false })).toBe(false);
    expect(marketingLandingCheckEnabled(false, { aiPolicyReadingEnabled: false, landingPageChecksEnabled: true })).toBe(false);
    expect(marketingLandingCheckEnabled(true, { aiPolicyReadingEnabled: false, landingPageChecksEnabled: true })).toBe(true);
  });

  it('allows only HEAD on the validated public HTTPS URL', () => {
    expect(permitsMarketingLandingPage(url('https://example.com/path?q=1'), 'HEAD', true)).toBe(true);
    expect(permitsMarketingLandingPage(url('https://example.com/path'), 'GET', true)).toBe(false);
    expect(permitsMarketingLandingPage(url('http://example.com/'), 'HEAD', true)).toBe(false);
    expect(permitsMarketingLandingPage(url('https://localhost/'), 'HEAD', true)).toBe(false);
    expect(permitsMarketingLandingPage(url('https://user@example.com/'), 'HEAD', true)).toBe(false);
    expect(permitsMarketingLandingPage(url('https://example.com/'), 'HEAD', false)).toBe(false);
  });
});
