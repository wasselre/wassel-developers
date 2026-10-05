import { isolatedHandler } from '../_lib/isolation.js';
import { getServiceSupabase } from '../_lib/supabaseServer.js';
export const config = { runtime: 'nodejs' };
async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return Response.json({ error: 'POST required' }, { status: 405 });
  const secret = process.env.ALK_SALES_INTAKE_SECRET;
  if (!secret) return Response.json({ error: 'Sales intake is not configured' }, { status: 503 });
  if (req.headers.get('authorization') !== `Bearer ${secret}`) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await req.json().catch(() => null) as { event_id?: string; source?: string; data?: Record<string, unknown> } | null;
  if (!body?.event_id || !['lead_form', 'campaign'].includes(body.source ?? '') || !body.data || body.event_id.length > 200) return Response.json({ error: 'Stable event_id, source and lead data required' }, { status: 400 });
  const { data, error } = await getServiceSupabase().rpc('alk_sales_intake', { p_event: `${body.source}:${body.event_id}`, p_source: body.source, p_data: body.data });
  return error ? Response.json({ error: error.message }, { status: 422 }) : Response.json({ client_id: data });
}
export default isolatedHandler(handler);
