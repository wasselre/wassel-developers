import { isolatedHandler } from '../_lib/isolation.js';
import { makeServiceClient } from '../_lib/serviceClient.js';

/**
 * GET /api/fleet/monitor — the control project's read-only, machine-only company check.
 * The bearer token is checked by public.fleet_monitor against this company's Vault hash.
 * Responses contain counts and states only, and authentication and database details stay hidden.
 */
export const config = {
  runtime: 'edge',
  regions: ['bom1'],
};

function reply(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

async function handler(req: Request): Promise<Response> {
  if (req.method !== 'GET') return reply(405, { error: 'method not allowed' }, { Allow: 'GET' });
  const token = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.get('authorization') ?? '')?.[1];
  if (!token) return reply(401, { error: 'unauthorized' });

  try {
    const db = makeServiceClient('api:fleet-monitor');
    if (!db) return reply(503, { error: 'unavailable' });
    const { data, error } = await db.rpc('fleet_monitor', { p_token: token });
    if (error) return reply(error.code === '28000' ? 401 : 503, { error: error.code === '28000' ? 'unauthorized' : 'unavailable' });
    return reply(200, data);
  } catch {
    return reply(503, { error: 'unavailable' });
  }
}

export default isolatedHandler(handler);
