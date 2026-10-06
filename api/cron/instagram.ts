import { isolatedHandler } from '../_lib/isolation.js';
import { nodeHandler } from '../_lib/instagram/http.js';
export const config = { runtime: 'nodejs', maxDuration: 300 };
export default isolatedHandler((req: Parameters<typeof nodeHandler>[0],res: Parameters<typeof nodeHandler>[1]) => nodeHandler(req,res,true));
