/**
 * Lane: accounts and post results, and the campaign page (Officer: Meta).
 *   ?accounts=kinds       one platform of each kind: Wassel's connection, the partner service, and four different reasons
 *   ?accounts=long        the longest reasons, with long account names
 *   ?accounts=off         automatic publishing is not switched on
 *   ?accounts=not-set-up  the company's social link is not set up
 *   ?accounts=unknown     the server has not said any platform's route
 *   ?accounts=own         the partner service is not set up, Wassel's own connections post, and one name is not read yet
 *   ?accounts=loading     the status never arrives
 *   ?accounts=failed      neither the status nor the routes can be read
 * Add &role=writer for someone who cannot open Connections.
 */
import type { ChannelsView, PublishRouteReason, PublishRouteView, SocialPlatform } from '@/lib/marketingOS/instagram';
import type { ResultPost, SocialResultsApi } from '@/pages/Marketing/social/SocialPage';
import { day, uuid, type Lane } from '../base';
import { campaign } from './campaign';
import { channels as usualChannels, publishing, samplePosts } from './planning';

const numbers = [
  { views: 18420, engagement: 1264, likes: 980, comments: 74, saves: 121, reach: 14210, shares: 89, clicks: 212 },
  { views: 7310, engagement: 402, likes: 318, comments: 21, saves: 40, reach: 6120, shares: 23, clicks: 64 },
  { views: 42870, engagement: 3910, likes: 3120, comments: 204, saves: 388, reach: 35600, shares: 198, clicks: null },
];
const none = { views: null, engagement: null, likes: null, comments: null, saves: null, reach: null, shares: null, clicks: null, measured_at: null, source: null };
const failed = (kind: 'expired' | 'permission' | 'story_viewers', code: string): Partial<ResultPost> => ({ ...none, read_state: 'error', read_error: { kind, code, message: 'sample' } });
/**
 * Every state of the Post results page, newest first. Each uses a post of the planning lane (its picture, words and
 * account); `n` 399 has no content in the app, so no picture. ?results=one|nine|none|off|nofacebook|loading|failed
 * shows one post, nine, none, Meta's numbers off, Facebook's off, the page while it loads, or a refused read.
 */
const shown: Array<{ n: number; at: number; title?: string; where?: string; over?: Partial<ResultPost> }> = [
  { n: 300, at: -0.2, over: { ...none, read_state: 'no_data' } },
  { n: 303, at: -1, over: { ...none, read_state: 'error', read_error: { kind: 'story_viewers', code: '10', message: 'sample' } } },
  { n: 304, at: -3 },
  { n: 302, at: -4, over: { engagement: null, saves: null } },
  { n: 301, at: -5 },
  { n: 306, at: -6, over: { saves: null, reach: null, views: 2140, source: 'api' } },
  { n: 305, at: -8, over: { saves: null, reach: null, source: 'api' } },
  { n: 308, at: -9, over: failed('permission', '200') },
  { n: 399, at: -11, title: 'صورة من حساب الشركة', where: 'instagram_feed' },
  { n: 307, at: -13, over: { ...none } },
  { n: 310, at: -15, over: { engagement: null, saves: null } },
  { n: 309, at: -18, over: failed('expired', '190') },
  { n: 311, at: -24, over: { saves: null, reach: null, source: 'api' } },
];
const posts: ResultPost[] = shown.map(({ n, at, title, where, over }, index) => {
  const post = samplePosts.find((p) => p.n === n);
  const place = where ?? post!.where, platform = place.split('_')[0]!;
  const meta = platform === 'instagram' || platform === 'facebook';
  return {
    publication_id: uuid(n + 400), content_id: uuid(n), title: title ?? post!.ar, platform, placement: place, published_at: day(at, post?.hour ?? 18), external_url: `https://example.com/p/${n}`,
    ...numbers[index % numbers.length]!, measured_at: day(0, 8), source: 'meta', read_state: meta ? 'ok' : null, read_error: null, read_at: meta ? day(0, 8) : null, meta_in_house: meta, ...over,
  };
});
const asked = new URLSearchParams(window.location.search).get('results');
const list = asked === 'none' ? [] : asked === 'one' ? posts.slice(2, 3) : asked === 'nine' ? posts.slice(0, 9) : posts;
export const socialResults: SocialResultsApi = {
  load: async () => {
    if (asked === 'loading') return new Promise(() => undefined);
    if (asked === 'failed') throw new Error('sample');
    return { posts: structuredClone(list) };
  },
  refresh: async () => ({ checked: list.length, updated: 0 }),
  capability: async () => ({ enabled: asked !== 'off', facebook: asked !== 'nofacebook' }),
  refreshMeta: async () => ({ outcome: 'ok', checked: list.length, updated: 1, noData: 0, errors: 0, stopped: false }),
};

const posting = (platform: SocialPlatform, route: 'in_house' | 'bundle', handle: string): PublishRouteView => ({ platform, route, reason: null, inHouseOn: route === 'in_house', bridgeOn: route === 'bundle', handle, accountId: uuid(60), connectionId: route === 'in_house' ? uuid(160) : null });
const closed = (platform: SocialPlatform, reason: PublishRouteReason, handle: string | null = null): PublishRouteView => ({ platform, route: null, reason, inHouseOn: false, bridgeOn: false, handle, accountId: null });
const off = (['instagram', 'facebook', 'tiktok', 'snapchat', 'linkedin', 'x'] as const).map((platform) => closed(platform, 'publishing_off'));
const ready: ChannelsView = { activated: true, team: 'ok', channels: [] };
const STATES: Record<string, { routes?: PublishRouteView[]; error?: string; load?: () => Promise<ChannelsView> }> = {
  kinds: {
    routes: [posting('instagram', 'in_house', 'waha.homes'), closed('facebook', 'connect_account'), posting('tiktok', 'bundle', 'waha.homes'), closed('snapchat', 'bridge_account_missing'), closed('linkedin', 'not_available'), closed('x', 'in_house_blocked')],
  },
  long: {
    routes: [closed('instagram', 'several_accounts'), closed('facebook', 'reconnect_meta', 'Waha Homes Riyadh and Eastern Province'), closed('tiktok', 'several_accounts', 'waha.homes.riyadh.official'), closed('snapchat', 'bridge_account_missing'), posting('linkedin', 'bundle', 'Waha Homes for Real Estate Development'), closed('x', 'bridge_unreachable')],
  },
  off: { routes: off, load: async () => ({ ...ready, activated: false }) },
  'not-set-up': { routes: off, load: async () => ({ ...ready, activated: false, team: 'not_configured' }) },
  own: {
    routes: [posting('instagram', 'in_house', 'Instagram business account 17800000000000000'), posting('facebook', 'in_house', 'Waha Homes'), posting('tiktok', 'in_house', 'waha.homes'), closed('snapchat', 'bridge_account_missing'), closed('linkedin', 'not_available'), closed('x', 'in_house_blocked')],
    load: async () => ({ ...ready, team: 'not_configured' }),
  },
  unknown: { load: async () => ready },
  loading: { routes: off, load: () => new Promise(() => undefined) },
  failed: { error: 'Publishing could not be reached.', load: async () => { throw new Error('Publishing could not be reached.'); } },
};
const state = STATES[new URLSearchParams(window.location.search).get('accounts') ?? ''];
// The routes come with the workspace every page shares, so a chosen state replaces them there.
if (state) Object.assign(publishing, { routes: state.routes, error: state.error });
export const channels = state ? state.load ?? (async () => ready) : usualChannels;
export const accounts: Lane = { ...campaign, name: 'accounts' };
