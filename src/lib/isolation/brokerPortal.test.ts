import { describe, expect, it } from 'vitest';
import { BROKER_TOKEN_RE, brokerPortalCapability, brokerPortalPathEnabled } from './brokerPortal';
import { newTrackedToken, trackedLinkCapability, trackedLinkPathEnabled } from './trackedLink';
import { apiPathEnabled } from './policy';

describe('broker portal capability', () => {
  it('opens its own two routes and nothing else', () => {
    expect(brokerPortalPathEnabled('/api/broker-portal')).toBe(true);
    expect(brokerPortalPathEnabled('/api/broker-portal-send')).toBe(true);
    expect(brokerPortalPathEnabled('/api/broker-portal/x')).toBe(false);
    expect(brokerPortalPathEnabled('/api/broker-portal', { enabled: false, apiPaths: brokerPortalCapability.apiPaths })).toBe(false);
    expect(apiPathEnabled('/api/broker-portal')).toBe(true);
    expect(apiPathEnabled('/api/broker-portal-send')).toBe(true);
  });
  it('never sends from the company\'s line', () => {
    expect(brokerPortalCapability.sending).toBe(false);
  });
  it('accepts only links in the issuing format', () => {
    expect(BROKER_TOKEN_RE.test('0123456789abcdef'.repeat(3))).toBe(true);
    expect(BROKER_TOKEN_RE.test('0123456789ABCDEF'.repeat(3))).toBe(false);
    expect(BROKER_TOKEN_RE.test('abc')).toBe(false);
  });
});

describe('tracked link capability', () => {
  it('opens its own two routes and nothing else', () => {
    expect(trackedLinkPathEnabled('/api/tracked-link')).toBe(true);
    expect(trackedLinkPathEnabled('/api/tracked-links/create')).toBe(true);
    expect(trackedLinkPathEnabled('/api/tracked-links')).toBe(false);
    expect(trackedLinkPathEnabled('/api/tracked-link', { enabled: false, apiPaths: trackedLinkCapability.apiPaths })).toBe(false);
    expect(apiPathEnabled('/api/tracked-link')).toBe(true);
    expect(apiPathEnabled('/api/tracked-links/create')).toBe(true);
  });
  it('makes short unambiguous tokens the pages and the database accept', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const t = newTrackedToken();
      expect(t).toMatch(/^[A-HJ-NP-Za-km-z2-9]{12}$/);
      seen.add(t);
    }
    expect(seen.size).toBe(500);
  });
});
