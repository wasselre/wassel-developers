import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { assertProjectUrl } from '../../../src/lib/isolation/policy.js';
import { AuthError } from '../auth.js';

export type RpcClient = Pick<SupabaseClient, 'rpc'>;

export function telephonyCallerClient(req: Request): RpcClient {
  const authorization = req.headers.get('Authorization');
  if (!authorization?.toLowerCase().startsWith('bearer ')) throw new AuthError(401, 'missing bearer token');
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const anon = process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !anon) throw new AuthError(503, 'Authentication is not configured.');
  return createClient(assertProjectUrl(url), anon, {
    auth: { persistSession: false }, global: { headers: { Authorization: authorization } },
  });
}
