import { isolatedHandler } from '../_lib/isolation.js';
import { handleWhatsAppLineProbe } from '../_lib/whatsappLineProbe.js';

export const config = { runtime: 'edge', regions: ['bom1'] };

async function handler(req: Request): Promise<Response> {
  return handleWhatsAppLineProbe(req);
}

export default isolatedHandler(handler);
