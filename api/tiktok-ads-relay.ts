import { isolatedHandler } from './_lib/isolation.js';
import { handleTikTokAdsRelay, relayNodeRoute } from './_lib/tiktokAds/relay.js';
/**
 * POST /api/tiktok-ads-relay (TikTok track B2). TikTok's API for Business refuses Indian addresses, and every
 * other function runs in Mumbai, so this is the one function that runs in Singapore (sin1, set for this file in
 * vercel.json `functions`). It carries only this deployment's own signed TikTok ads requests, sends each through
 * the same network guard and returns TikTok's answer. No account: the caller is this deployment's own code.
 * See src/lib/isolation/tiktokAdsRelay.ts and api/_lib/tiktokAds/relay.ts.
 */
export const config = { runtime: 'nodejs', maxDuration: 60, regions: ['sin1'] };

export default isolatedHandler(relayNodeRoute(req => handleTikTokAdsRelay(req)), '/api/tiktok-ads-relay');
