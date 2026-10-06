import { isolatedHandler } from './_lib/isolation.js';
import { nodeHandler } from './_lib/instagram/http.js';
export const config = { runtime: 'nodejs', maxDuration: 300 };
export default isolatedHandler(nodeHandler);
