import { isolatedHandler } from './_lib/isolation.js';
import { handleTikTokMedia, streamingNodeRoute } from './_lib/tiktokMedia/route.js';
/**
 * GET|HEAD /api/tiktok-media/<name>, handed here by middleware.ts as /api/tiktok-media?f=<name> (TT-D2).
 * No account: TikTok's servers download one approved Direct Post video by a signed link that expires,
 * and read TikTok's URL-prefix verification file. See api/_lib/tiktokMedia/ and docs/app-review/tiktok.md.
 * It streams; maxDuration 800 is set for this file in vercel.json, for a large video on a slow download.
 */
export const config = { runtime: 'nodejs', regions: ['bom1'] };

export default isolatedHandler(streamingNodeRoute(req => handleTikTokMedia(req)), '/api/tiktok-media');
