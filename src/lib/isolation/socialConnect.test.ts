import { describe, expect, it } from 'vitest';
import {
  connectRedirectUri,
  metaAdAccountPickerEnabled,
  permitsConnectTokenExchange,
  socialConnectPathEnabled,
  socialConnectPlatformEnabled,
  type SocialConnectCapability,
} from './socialConnect';

const capability = (connectEnabled: boolean, platformEnabled = true): SocialConnectCapability => ({
  connectEnabled,
  relayOrigin: 'https://connect.wassel.re',
  platforms: {
    meta: { enabled: platformEnabled },
    tiktok: { enabled: platformEnabled },
    snapchat: { enabled: platformEnabled },
    google_ads: { enabled: platformEnabled },
    linkedin: { enabled: platformEnabled },
    x: { enabled: platformEnabled },
  },
});

const metaTokenUrl = 'https://graph.facebook.com/v26.0/oauth/access_token?client_id=id&redirect_uri=https%3A%2F%2Fconnect.wassel.re%2Fcallback%2Fmeta&client_secret=secret&code=code';

describe('social Connect capability', () => {
  it('opens only the reviewed Connect paths while the capability is on', () => {
    expect(socialConnectPathEnabled('/api/connect/start', capability(true))).toBe(true);
    expect(socialConnectPathEnabled('/api/connect/callback', capability(true))).toBe(true);
    expect(socialConnectPathEnabled('/api/connect/disconnect', capability(true))).toBe(true);
    expect(socialConnectPathEnabled('/api/connect/other', capability(true))).toBe(false);
    expect(socialConnectPathEnabled('/api/connect/start', capability(false))).toBe(false);
    expect(socialConnectPathEnabled('/api/connect/callback', capability(false))).toBe(false);
    expect(socialConnectPathEnabled('/api/connect/disconnect', capability(false))).toBe(false);
  });

  it('opens the Meta ad-account picker only with Connect, Meta and its own switch on (off by default)', () => {
    const path = '/api/connect/ad-accounts';
    expect(socialConnectPathEnabled(path, capability(true))).toBe(false);
    expect(metaAdAccountPickerEnabled(capability(true))).toBe(false);
    expect(socialConnectPathEnabled(path, { ...capability(true), metaAdAccountPickerEnabled: true })).toBe(true);
    expect(socialConnectPathEnabled(path, { ...capability(true, false), metaAdAccountPickerEnabled: true })).toBe(false);
    expect(socialConnectPathEnabled(path, { ...capability(false), metaAdAccountPickerEnabled: true })).toBe(false);
    expect(metaAdAccountPickerEnabled()).toBe(false);
  });

  it('requires both the global and platform switches', () => {
    expect(socialConnectPlatformEnabled('meta', capability(true))).toBe(true);
    expect(socialConnectPlatformEnabled('meta', capability(true, false))).toBe(false);
    expect(socialConnectPlatformEnabled('meta', capability(false))).toBe(false);
  });

  it('builds only an HTTPS relay callback with no path, credentials or port', () => {
    expect(connectRedirectUri('meta', capability(true))).toBe('https://connect.wassel.re/callback/meta');
    for (const relayOrigin of ['http://connect.wassel.re', 'https://user@connect.wassel.re', 'https://connect.wassel.re:444', 'https://connect.wassel.re/path']) {
      expect(() => connectRedirectUri('meta', { ...capability(true), relayOrigin })).toThrow('Invalid Connect relay origin');
    }
  });

  it('allows only the documented token exchange while both switches and the env flag are on', () => {
    const url = new URL('https://open.tiktokapis.com/v2/oauth/token/');
    expect(permitsConnectTokenExchange(url, 'POST', true, capability(true))).toBe(true);
    expect(permitsConnectTokenExchange(url, 'POST', false, capability(true))).toBe(false);
    expect(permitsConnectTokenExchange(url, 'POST', true, capability(false))).toBe(false);
    expect(permitsConnectTokenExchange(url, 'POST', true, capability(true, false))).toBe(false);
    expect(permitsConnectTokenExchange(url, 'GET', true, capability(true))).toBe(false);
  });

  it("permits Meta's documented GET exchange with exactly its documented query fields", () => {
    expect(permitsConnectTokenExchange(new URL(metaTokenUrl), 'GET', true, capability(true))).toBe(true);
    expect(permitsConnectTokenExchange(new URL(metaTokenUrl), 'POST', true, capability(true))).toBe(false);
    expect(permitsConnectTokenExchange(new URL('https://graph.facebook.com/v26.0/oauth/access_token'), 'GET', true, capability(true))).toBe(false);
    expect(permitsConnectTokenExchange(new URL(`${metaTokenUrl}&extra=1`), 'GET', true, capability(true))).toBe(false);
  });

  it('refuses other hosts, paths, queries, credentials and fragments', () => {
    const on = capability(true);
    expect(permitsConnectTokenExchange(new URL('https://example.test/v2/oauth/token/'), 'POST', true, on)).toBe(false);
    expect(permitsConnectTokenExchange(new URL('https://open.tiktokapis.com/v2/oauth/token'), 'POST', true, on)).toBe(false);
    expect(permitsConnectTokenExchange(new URL('https://open.tiktokapis.com/v2/oauth/token/?code=code'), 'POST', true, on)).toBe(false);
    expect(permitsConnectTokenExchange(new URL('https://u:p@open.tiktokapis.com/v2/oauth/token/'), 'POST', true, on)).toBe(false);
    expect(permitsConnectTokenExchange(new URL('https://open.tiktokapis.com/v2/oauth/token/#fragment'), 'POST', true, on)).toBe(false);
  });
});
