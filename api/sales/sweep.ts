import { isolatedHandler } from '../_lib/isolation.js';
import { getServiceSupabase } from '../_lib/supabaseServer.js';
export const config = { runtime: 'nodejs' };
async function handler(req: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (!secret) return Response.json({ error: 'Sales scheduler is not configured' }, { status: 503 });
  if (req.headers.get('authorization') !== `Bearer ${secret}`) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const { data, error } = await getServiceSupabase().rpc('alk_sales_sweep', {});
  return error ? Response.json({ error: error.message }, { status: 500 }) : Response.json({ processed: data });
}
export default isolatedHandler(handler);
