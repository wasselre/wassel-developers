import { isolatedHandler } from '../_lib/isolation.js';
import { handleWhatsAppLineOrderCallback } from '../_lib/whatsappLineOrderCallback.js';
export const config = { runtime: 'edge', regions: ['bom1'] };
async function handler(req: Request): Promise<Response> { return handleWhatsAppLineOrderCallback(req); }
export default isolatedHandler(handler);
