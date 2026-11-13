import { describe, expect, it } from 'vitest';
import { buildPlatformData } from '../marketing/bundleSocial';
import { bundleErrorText } from '../social/adapters/bundle';
import { resultFor } from './runner';
import * as provider from './provider';

// Facebook, LinkedIn and X through bundle.social (the bridge), from bundle's platform-parameters
// reference read 2026-11-13. Built to the published spec, not observed live.
const up = (kind: string, n = 1) => Array.from({ length: n }, (_, i) => ({ id: `u${i}`, kind })) as never;
const data = (platform: string, uploads: never, extra: { placement?: 'feed' | 'story'; placementKey?: string; text?: string } = {}) =>
  buildPlatformData(platform, { text: extra.text ?? 'Approved text', uploads, placement: extra.placement, placementKey: extra.placementKey });

describe('bridge post data', () => {
  it('Facebook post, Reel and Story', () => {
    expect(data('facebook', up('photo', 3))).toEqual({ socialAccountType: 'FACEBOOK', data: { FACEBOOK: { type: 'POST', text: 'Approved text', uploadIds: ['u0', 'u1', 'u2'] } } });
    expect(data('facebook', up('video'), { placementKey: 'facebook_reels' })?.data).toEqual({ FACEBOOK: { type: 'REEL', text: 'Approved text', uploadIds: ['u0'] } });
    expect(data('facebook', up('photo'), { placement: 'story' })?.data).toEqual({ FACEBOOK: { type: 'STORY', uploadIds: ['u0'] } });
    expect(() => data('facebook', up('photo', 2), { placementKey: 'facebook_reels' })).toThrow(/one video/);
  });
  it('LinkedIn needs its text and takes images or one video', () => {
    expect(data('linkedin', up('photo', 2))).toEqual({ socialAccountType: 'LINKEDIN', data: { LINKEDIN: { text: 'Approved text', uploadIds: ['u0', 'u1'] } } });
    expect(() => data('linkedin', up('photo'), { text: ' ' })).toThrow(/text/);
    expect(() => data('linkedin', up('video', 2))).toThrow(/single video/);
  });
  it('X is TWITTER at bundle: 280 characters, up to 4 images or one video', () => {
    expect(data('x', up('photo', 4))).toEqual({ socialAccountType: 'TWITTER', data: { TWITTER: { text: 'Approved text', uploadIds: ['u0', 'u1', 'u2', 'u3'] } } });
    expect(() => data('x', up('photo', 5))).toThrow(/4 images/);
    expect(() => data('x', up('photo'), { text: 'a'.repeat(281) })).toThrow(/280/);
    expect(provider.TYPE.x).toBe('TWITTER');
  });
});

describe('bridge errors in plain words', () => {
  const post: provider.ProviderPost = { id: 'p', teamId: 't', organizationId: 'o', referenceKey: 'k', status: 'ERROR', socialAccounts: [] };
  it('uses bundle\'s user-facing message for the platform, then its short error', () => {
    expect(bundleErrorText({ errorsVerbose: { TWITTER: { userFacingMessage: 'The post is a duplicate.' } }, errors: { TWITTER: 'dup' } }, 'TWITTER')).toBe('The post is a duplicate.');
    expect(bundleErrorText({ errors: { LINKEDIN: 'Token expired' } }, 'LINKEDIN')).toBe('Token expired');
    expect(bundleErrorText({}, 'LINKEDIN')).toBeNull();
    expect(resultFor({ ...post, errors: { INSTAGRAM: 'Media is too large' } }).error).toBe('Media is too large');
    expect(resultFor(post).error).toContain('requires attention');
  });
});
