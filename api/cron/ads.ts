import { isolatedHandler } from '../_lib/isolation.js';
import { adsMonitorHttp } from '../_lib/ads/monitor.js';
import { nodeHandler } from '../_lib/adRoutes/http.js';
export const config={runtime:'nodejs',maxDuration:60};
export default isolatedHandler(nodeHandler(req=>adsMonitorHttp(req),'/api/cron/ads'));
