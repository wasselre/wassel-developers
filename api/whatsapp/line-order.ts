import { isolatedHandler } from '../_lib/isolation.js';
import { handleWhatsAppLineOrder } from '../_lib/whatsappLineOrders.js';
export const config = { runtime: 'edge', regions: ['bom1'] };
async function handler(req: Request): Promise<Response> { return handleWhatsAppLineOrder(req); }
export default isolatedHandler(handler);
