import { create } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import type { PublishRouteView } from '@/lib/marketingOS/instagram';
import { PUBLISH_PLATFORMS, routeReasonText, routesFor, routeText } from '@/lib/marketingOS/publishRoutes';

vi.mock('../StudioWorkspace', () => ({
  Status: ({ tone, children }: { tone: string; children: unknown }) => <span data-tone={tone}>{children as string}</span>,
}));
vi.mock('./SocialPage', () => ({ platformName: (p: string) => p.toUpperCase() }));
vi.mock('../StudioForms', () => ({}));

import { PublishRoutes } from './PublishRoutes';
import { tiktokSettingsReady } from '../StudioPublishing';

const view = (patch: Partial<PublishRouteView>): PublishRouteView => ({ platform: 'instagram', route: null, reason: null, inHouseOn: false, bridgeOn: false, handle: null, accountId: null, ...patch });

describe('publishing routes on the screen', () => {
  it('lists all six platforms, closed with a reason when the server has not said', () => {
    const routes = routesFor(undefined);
    expect(routes.map(r => r.platform)).toEqual(PUBLISH_PLATFORMS);
    expect(routes.every(r => r.route === null && r.reason === 'publishing_off')).toBe(true);
    expect(routesFor([view({ platform: 'x', route: 'bundle' })]).find(r => r.platform === 'x')?.route).toBe('bundle');
  });

  it('says the route and the reasons in plain Arabic and English', () => {
    expect(routeText('in_house', false)).toMatch(/^Through .*'s own connection$/);
    expect(routeText('bundle', true)).toContain('bundle.social');
    expect(routeReasonText('x', 'in_house_blocked', false)).toContain("own X sign-in is not finished yet, and the bridge is not set up for X.");
    expect(routeReasonText('tiktok', 'connect_account', true)).toBe('اربط حساب تيك توك للشركة من صفحة الحسابات.');
    expect(routeReasonText('linkedin', 'not_available', false)).toContain('Waiting for LinkedIn');
    for (const reason of ['publishing_off', 'connect_account', 'several_accounts', 'in_house_blocked', 'bridge_account_missing', 'bridge_unreachable', 'not_available'] as const) {
      expect(routeReasonText('facebook', reason, true)).not.toMatch(/[٠-٩]/);
    }
  });

  it('shows each platform as own connection, bridge or unavailable with its reason', () => {
    const tree = create(<PublishRoutes ar={false} chosen="tiktok" routes={[
      view({ platform: 'instagram', route: 'in_house', handle: 'brand' }),
      view({ platform: 'tiktok', route: 'bundle' }),
      view({ platform: 'x', reason: 'in_house_blocked' }),
    ]} />);
    const text = JSON.stringify(tree.toJSON());
    expect(text).toContain('Own connection');
    expect(text).toContain('Bridge');
    expect(text).toContain('Unavailable');
    expect(text).toContain("own X sign-in is not finished yet");
    const rows = tree.root.findAllByType('li');
    expect(rows.map(r => r.props['aria-current'])).toEqual([undefined, 'true', undefined]);
  });
});

describe('TikTok choices before scheduling', () => {
  const base = { privacyLevel: 'SELF_ONLY', commercialContent: false, brandOrganic: false, brandContent: false, allowComment: false, allowDuet: false, allowStitch: false, musicConfirmed: true, brandedPolicyConfirmed: false };
  it('needs an audience, the music confirmation, and a complete disclosure', () => {
    expect(tiktokSettingsReady(null)).toBe(false);
    expect(tiktokSettingsReady(base)).toBe(true);
    expect(tiktokSettingsReady({ ...base, musicConfirmed: false })).toBe(false);
    expect(tiktokSettingsReady({ ...base, privacyLevel: null })).toBe(false);
    expect(tiktokSettingsReady({ ...base, commercialContent: true })).toBe(false);
    expect(tiktokSettingsReady({ ...base, privacyLevel: 'PUBLIC_TO_EVERYONE', commercialContent: true, brandContent: true })).toBe(false);
    expect(tiktokSettingsReady({ ...base, privacyLevel: 'PUBLIC_TO_EVERYONE', commercialContent: true, brandContent: true, brandedPolicyConfirmed: true })).toBe(true);
  });
});
