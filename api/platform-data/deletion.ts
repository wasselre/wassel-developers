import { isolatedHandler } from '../_lib/isolation.js';
import { getServiceSupabase } from '../_lib/supabaseServer.js';
import { handlePlatformDataDeletion } from '../_lib/platformData/deletion.js';

export const config = {
  runtime: 'edge',
  regions: ['bom1'],
};

export function platformDataDeletionHandler(req: Request): Promise<Response> {
  return handlePlatformDataDeletion(req, { service: getServiceSupabase });
}

export default isolatedHandler(platformDataDeletionHandler);
