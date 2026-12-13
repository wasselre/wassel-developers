/** Lane: accounts and post results, and the campaign page (Officer: Meta). */
import type { ResultPost, SocialResultsApi } from '@/pages/Marketing/social/SocialPage';
import { day, uuid, type Lane } from '../base';
import { channels, samplePosts } from './planning';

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
export { channels };
export const accounts: Lane = { name: 'accounts' };
