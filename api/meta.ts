import { isolatedHandler } from './_lib/isolation.js';
import { nodeHandler } from './_lib/meta/http.js';
export const config = { runtime: 'nodejs', maxDuration: 60 };
export default isolatedHandler(nodeHandler);
