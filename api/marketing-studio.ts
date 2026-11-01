import { isolatedHandler } from './_lib/isolation.js';
import { nodeHandler } from './_lib/studio/http.js';
export const config = { runtime: 'nodejs', maxDuration: 30 };
export default isolatedHandler(nodeHandler);
