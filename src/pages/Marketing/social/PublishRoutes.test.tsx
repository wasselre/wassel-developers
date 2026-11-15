import { create } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import type { PublishRouteView } from '@/lib/marketingOS/instagram';
import { PUBLISH_PLATFORMS, publishErrorText, routeBadge, routeReasonText, routesFor, routeText, tiktokChoicesText } from '@/lib/marketingOS/publishRoutes';

vi.mock('../StudioWorkspace', () => ({
  Status: ({ tone, children }: { tone: string; children: unknown }) => <span data-tone={tone}>{children as string}</span>,
}));
vi.mock('./SocialPage', () => ({ platformName: (p: string) => p.toUpperCase(), CONNECT_REASONS: new Set(), CONNECTIONS_HOLDER: ['', ''] }));
vi.mock('@/hooks/usePermission', () => ({ useCanAccessPage: () => true }));
vi.mock('../StudioForms', () => ({}));

import { PublishRoutes } from './PublishRoutes';
import { tiktokSettingsReady } from '../StudioPublishing';

const view = (patch: Partial<PublishRouteView>): PublishRouteView => ({ platform: 'instagram', route: null, reason: null, inHouseOn: false, bridgeOn: false, handle: null, accountId: null, ...patch });
const REASONS = ['publishing_off', 'connect_account', 'several_accounts', 'in_house_blocked', 'bridge_account_missing', 'bridge_unreachable', 'not_available', 'unknown', 'reconnect_tiktok', 'reconnect_meta'] as const;

describe('publishing routes on the screen', () => {
  it('lists all six platforms, closed with a reason when the server has not said', () => {
    expect(routesFor(undefined).map(r => r.platform)).toEqual(PUBLISH_PLATFORMS);
    expect(routesFor(undefined).every(r => r.route === null && r.reason === 'publishing_off')).toBe(true);
    expect(routesFor(undefined, true).every(r => r.reason === 'unknown')).toBe(true);
    expect(routesFor([view({ platform: 'x', route: 'bundle' })]).find(r => r.platform === 'x')?.route).toBe('bundle');
  });

  it('closes an in-house TikTok route that has no connection to read its options from', () => {
    const tiktok = routesFor([view({ platform: 'tiktok', route: 'in_house' })]).find(r => r.platform === 'tiktok');
    expect(tiktok).toMatchObject({ route: null, reason: 'reconnect_tiktok' });
  });

  it('never names the partner service or a bridge, in either language', () => {
    const said = [
      ...PUBLISH_PLATFORMS.flatMap(p => REASONS.flatMap(r => [routeReasonText(p, r, true), routeReasonText(p, r, false)])),
      ...PUBLISH_PLATFORMS.flatMap(p => (['in_house', 'bundle', null] as const).flatMap(r => [routeText(p, r, true), routeText(p, r, false), routeBadge(r, true), routeBadge(r, false)])),
    ];
    for (const text of said) {
      expect(text).not.toMatch(/bundle|bridge|sign-in/i);
      expect(text).not.toMatch(/[٠-٩]/);
    }
    expect(routeText('tiktok', 'bundle', false)).toMatch(/^Posts through a partner service until TikTok approves .*'s own connection\.$/);
    expect(routeReasonText('tiktok', 'bridge_account_missing', false)).toContain('Contact support');
    expect(routeReasonText('tiktok', 'bridge_unreachable', false)).toBe('The partner service did not answer. Try again shortly.');
    expect(routeReasonText('instagram', 'reconnect_meta', false)).toBe('Reconnect the chosen Facebook Page or Instagram account, in Connections.');
    expect(routeReasonText('facebook', 'several_accounts', false)).toBe('Choose which Facebook Page and Instagram account to use, in Connections.');
    expect(routeReasonText('x', 'unknown', true)).toBe('تعذرت قراءة حالة النشر. حاول مرة أخرى.');
  });

  it('turns a refusal\'s reason into the reader\'s language', () => {
    expect(publishErrorText(Object.assign(new Error('x'), { reason: 'connect_account' }), 'tiktok', true)).toBe('اربط حساب تيك توك للشركة من صفحة الحسابات المتصلة.');
    expect(publishErrorText(new Error('plain'), 'tiktok', true)).toBeNull();
  });

  it('shows each platform with its badge, its reason, the handle, and the chosen one marked', () => {
    const tree = create(<PublishRoutes ar={false} chosen="tiktok" routes={[
      view({ platform: 'instagram', route: 'in_house', handle: 'brand' }),
      view({ platform: 'tiktok', route: 'bundle' }),
      view({ platform: 'x', reason: 'in_house_blocked' }),
    ]} />);
    const text = JSON.stringify(tree.toJSON());
    expect(text).toMatch(/'s connection/);
    expect(text).toContain('Partner service');
    expect(text).toContain('Unavailable');
    expect(text).toContain('@');
    expect(text).toContain('Chosen');
    expect(text).toContain("own X connection is not finished yet");
    const rows = tree.root.findAllByType('li');
    expect(rows.map(r => r.props['aria-current'])).toEqual([undefined, 'true', undefined]);
    expect(rows.every(r => r.props.className === 'publish-routes__row')).toBe(true);
  });
});

describe('TikTok choices', () => {
  const base = { privacyLevel: 'SELF_ONLY', commercialContent: false, brandOrganic: false, brandContent: false, allowComment: false, allowDuet: false, allowStitch: false, musicConfirmed: true, brandedPolicyConfirmed: false };
  it('needs an audience, the music confirmation, and a complete disclosure before scheduling', () => {
    expect(tiktokSettingsReady(null)).toBe(false);
    expect(tiktokSettingsReady(base)).toBe(true);
    expect(tiktokSettingsReady({ ...base, musicConfirmed: false })).toBe(false);
    expect(tiktokSettingsReady({ ...base, privacyLevel: null })).toBe(false);
    expect(tiktokSettingsReady({ ...base, commercialContent: true })).toBe(false);
    expect(tiktokSettingsReady({ ...base, privacyLevel: 'PUBLIC_TO_EVERYONE', commercialContent: true, brandContent: true })).toBe(false);
    expect(tiktokSettingsReady({ ...base, privacyLevel: 'PUBLIC_TO_EVERYONE', commercialContent: true, brandContent: true, brandedPolicyConfirmed: true })).toBe(true);
  });
  it('reads the saved choices back in words for the person releasing a held post', () => {
    expect(tiktokChoicesText({ privacy_level: 'FOLLOWER_OF_CREATOR', allow_comment: true, commercial_content: true, brand_organic_toggle: true }, false)).toEqual([
      'Who can watch: Followers', 'Comments: allowed · Duet: off · Stitch: off', 'Commercial content: Your brand',
    ]);
  });
});
