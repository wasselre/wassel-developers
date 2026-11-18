import { isolatedHandler } from '../_lib/isolation.js';
import { nodeHandler } from '../_lib/instagram/http.js';
import { adsMonitorHttp } from '../_lib/ads/monitor.js';
import { nodeHandler as adaptRequest } from '../_lib/adRoutes/http.js';
export const config = { runtime: 'nodejs', maxDuration: 300 };
const instagram = isolatedHandler((req: Parameters<typeof nodeHandler>[0], res: Parameters<typeof nodeHandler>[1]) => nodeHandler(req, res, true));
const ads = adaptRequest(adsMonitorHttp, '/api/cron/instagram');
/** The paid-ads task has its own deployment, capability, auth and module checks. */
export default function handler(req: Parameters<typeof nodeHandler>[0], res: Parameters<typeof nodeHandler>[1]) {
  if (new URL(req.url ?? '/', 'https://app.invalid').searchParams.has('task')) return ads(req, res);
  return instagram(req, res);
}
