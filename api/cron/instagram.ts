import { isolatedHandler } from '../_lib/isolation.js';
import { instagramCronPreGate, nodeHandler } from '../_lib/instagram/http.js';
export const config = { runtime: 'nodejs', maxDuration: 300 };
// The timer runs on every company's deployment: its own checks answer before the module gate reads the database.
export default isolatedHandler((req: Parameters<typeof nodeHandler>[0],res: Parameters<typeof nodeHandler>[1]) => nodeHandler(req,res,true), undefined, instagramCronPreGate);
