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
import { channels as usualChannels, publishing, samplePosts } from './planning';

const numbers = [
  { views: 18420, engagement: 1264, likes: 980, comments: 74, saves: 121, reach: 14210, shares: 89, clicks: 212 },
  { views: 7310, engagement: 402, likes: 318, comments: 21, saves: 40, reach: 6120, shares: 23, clicks: 64 },
  { views: 42870, engagement: 3910, likes: 3120, comments: 204, saves: 388, reach: 35600, shares: 198, clicks: null },
];
const posts: ResultPost[] = samplePosts.filter((p) => p.state === 'published').map((post, index) => ({
  publication_id: uuid(post.n + 400), content_id: uuid(post.n), title: post.ar, platform: post.where.split('_')[0]!, placement: post.where, published_at: day(post.at ?? 0, post.hour), external_url: `https://example.com/p/${post.n}`,
  ...numbers[index % numbers.length]!, measured_at: day(0, 8), source: 'meta', read_state: 'ok', read_error: null, read_at: day(0, 8), meta_in_house: post.where.startsWith('instagram') || post.where.startsWith('facebook'),
}));
export const socialResults: SocialResultsApi = {
  load: async () => ({ posts: structuredClone(posts) }),
  refresh: async () => ({ checked: posts.length, updated: 0 }),
  capability: async () => ({ enabled: true, facebook: true }),
  refreshMeta: async () => ({ outcome: 'ok', checked: posts.length, updated: 0, noData: 0, errors: 0, stopped: false }),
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
export const accounts: Lane = { name: 'accounts' };
