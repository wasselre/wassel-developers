import { createClient } from '@supabase/supabase-js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AuthError, verifySupabaseJWT } from '../auth.js';
import { assertProjectUrl } from '../../../src/lib/isolation/policy.js';
import { checkMetaConnection } from './connection.js';

async function authorize(req: Request): Promise<void> {
  await verifySupabaseJWT(req);
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) throw new AuthError(503, 'Alkhoyool authentication is not configured.');
  const db = createClient(assertProjectUrl(url), key, { auth: { persistSession: false },
    global: { headers: { Authorization: req.headers.get('authorization')! } } });
  // The existing RPC authorizes approved marketing administrators under the caller JWT.
  const allowed = await db.rpc('alkhoyool_instagram_authorize');
  if (allowed.error || allowed.data !== true) throw new AuthError(403, 'Marketing administrator required.');
}

export async function metaHttp(req: Request, deps = { authorize, check: checkMetaConnection }): Promise<Response> {
  const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  if (req.method !== 'GET') return reply({ error: 'Meta advertising changes are not activated.' }, 405);
  if (new URL(req.url).search) return reply({ error: 'Unsupported connection request.' }, 400);
  try {
    await deps.authorize(req);
    return reply(await deps.check());
  } catch (error) {
    if (error instanceof AuthError) return reply({ error: error.message }, error.status);
    return reply({ error: 'Meta connection check unavailable.' }, 503);
  }
}

export async function nodeHandler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) if (value) headers.set(key, Array.isArray(value) ? value.join(',') : value);
  const response = await metaHttp(new Request(new URL(req.url ?? '/api/meta', 'https://alkhoyool.invalid'), { method: req.method, headers }));
  res.statusCode = response.status;
  response.headers.forEach((value, key) => res.setHeader(key, value));
  res.end(await response.text());
}
